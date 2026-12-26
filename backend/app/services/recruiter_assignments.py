from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import delete, select, update
from app.db.models.recruitment import CandidateModel, InterviewLoopModel
from app.db.models.recruitment import RecruiterAssignmentModel as Assignment
from app.schemas.recruitment import JobPosting, RecruiterAssignment


def parse_assignments(raw):
    try:
        rows = TypeAdapter(list[RecruiterAssignment]).validate_json(raw)
        return JobPosting.distinct_assignments(rows)
    except (ValueError, ValidationError) as exc:
        raise HTTPException(422, "Enter a name, valid email and HR or TR for each unique assignment.") from exc


async def assignment_map(db, ids):
    if not ids:
        return {}
    result = {}
    rows = await db.scalars(select(Assignment).where(Assignment.job_id.in_(ids)).order_by(Assignment.type, Assignment.email))
    for row in rows:
        result.setdefault(row.job_id, []).append(RecruiterAssignment.model_validate(row).model_dump())
    return result


async def remove_assignments(db, job_id):
    await db.execute(delete(Assignment).where(Assignment.job_id == job_id))


async def replace_assignments(db, job_id, team):
    previous = (await assignment_map(db, [job_id])).get(job_id, [])
    if {(r["email"], r["type"]) for r in previous} != {(r.email, r.type) for r in team}:
        candidates = select(CandidateModel.id).where(CandidateModel.job_id == job_id)
        # Never release reservations while the meeting is still live at the providers.
        today = datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat()
        incoming = {(r.email, r.type) for r in team}
        bookings = await db.scalars(select(InterviewLoopModel).where(
            InterviewLoopModel.candidate_id.in_(candidates), InterviewLoopModel.day >= today).with_for_update())
        for loop in bookings:
            if any(s.get("operation") or s.get("pendingCancellations") or s.get("pendingZoom") for s in loop.sessions):
                raise HTTPException(409, "Resolve in-progress bookings before changing interviewers.")
            if any(s.get("zoomMeetingId") and (s["email"], s["type"]) not in incoming for s in loop.sessions):
                raise HTTPException(409, "Reopen the scheduled Zoom interviews before removing their interviewer.")
        await db.execute(update(InterviewLoopModel).where(InterviewLoopModel.candidate_id.in_(candidates))
                         .values(version=InterviewLoopModel.version+1))
    await remove_assignments(db, job_id)
    db.add_all([Assignment(job_id=job_id, **r.model_dump()) for r in team])
    await db.flush()
