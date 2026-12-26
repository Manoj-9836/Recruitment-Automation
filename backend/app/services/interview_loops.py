"""Local onsite planning. A 15-minute reservation is the unit of booking."""
from datetime import date, datetime, timedelta, timezone
import hashlib
from app.services.connected_accounts import owner_key
from app.services.recruiter_assignments import assignment_map
from app.services.recruiter_availability import expand_busy_time

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.recruitment import (
    CandidateModel,
    ConnectedAccount,
    InterviewLoopModel,
    InterviewReservationModel,
    RecruiterAvailabilityModel,
)

from app.services.interview_policy import ZONE, START_HOUR, STEP, MINUTES, SESSIONS, START_COUNT, CELLS, POLICY
LOCAL_TIME = timezone(timedelta(hours=5, minutes=30), "IST")
# Working day starts at 09:00. Each unit represents a quarter hour.
BLOCKS: list[tuple[int, int, int, str]] = []


class Session(BaseModel):
    row: int = Field(ge=0)
    start: int = Field(ge=0, le=START_COUNT - 1)


class LoopEdit(BaseModel):
    version: int = Field(ge=1)
    sessions: list[Session] = Field(min_length=SESSIONS, max_length=SESSIONS)
    booked: bool
    confirmCancellation: bool = False
    confirmManualCancellation: bool = False
    confirmRecovery: bool = False
    detachZoom: bool = False


async def admin_connections(db, email):
    owner = owner_key("hr", email)
    providers = set(await db.scalars(select(ConnectedAccount.provider).where(ConnectedAccount.owner == owner)))
    return [label for provider, label in (("zoom", "Zoom"), ("google-calendar", "Google Calendar"))
            if provider not in providers]


def session_key(candidate_id, day, slot):
    # Pre-existing bookings lack a public identifier. Never expose the Zoom ID.
    if slot.get("sessionKey"):
        return slot["sessionKey"]
    identity = f"{candidate_id}|{day}|{slot['start']}|{slot.get('zoomJoinUrl')}"
    return hashlib.sha256(identity.encode()).hexdigest()[:32]


def zoom_access(day, slot):
    start = datetime.fromisoformat(day).replace(hour=START_HOUR, tzinfo=LOCAL_TIME) + timedelta(minutes=STEP * slot["start"])
    now = datetime.now(LOCAL_TIME)
    if now >= start + timedelta(minutes=MINUTES):
        return "ended"
    if now < start - timedelta(minutes=5):
        return "upcoming"
    return "open" if slot.get("startedAt") else "waiting"


def panel_for(team):
    if not team:
        return [dict(name="Unassigned", type="Interview", resource=0, missingConnections=["Interviewer"])]
    return [dict(name=r["name"], email=r["email"], type=r["type"],
                 missingConnections=r.get("missingConnections", []),
                 resource=-1-int.from_bytes(hashlib.sha256(r["email"].encode()).digest()[:4], "big") % (2**31-1))
            for r in team]


def projected_sessions(loop, team):
    keys = [(r["email"], r["type"]) for r in team]
    sessions = []
    for slot in loop.sessions:
        owner = (slot.get("email"), slot.get("type"))
        row = keys.index(owner) if owner in keys else slot["row"] % (len(keys) or 1)
        sessions.append(dict(row=row, start=slot["start"]))
    return sessions


def pending_cancellations(loop):
    return [(index, item) for index, slot in enumerate(loop.sessions)
            for item in slot.get("pendingCancellations", [])]


def cancellation_summary(loop):
    return [dict(session=index + 1, provider=item["provider"], reason=item["reason"],
                 meetingId=item["id"] if item["provider"] == "zoom" else None)
            for index, item in pending_cancellations(loop)]


def operation(loop):
    return loop.sessions[0].get("operation") if loop.sessions else None


def serialize(loop, team=()):
    # The admin planner can identify retained meetings without receiving their passcodes.
    retained = [s["pendingZoom"] for s in loop.sessions if s.get("pendingZoom")] if not loop.booked else []
    op = operation(loop)
    progress = {key: op[key] for key in ("action","session","provider","timestamp")} if op else None
    return dict(operation=progress, pendingCancellations=cancellation_summary(loop), savedZoomIds=[m["id"] for m in retained],
                zoomIssue=next((m["issue"] for m in retained if m.get("issue")), None),
                candidateId=loop.candidate_id, day=loop.day, timezone=ZONE, panel=panel_for(team),
                sessions=projected_sessions(loop, team), booked=loop.booked, version=loop.version)


def new_plan(candidate_id, team=()):
    # A new timeline is an editable draft. Only suggest() checks live calendars.
    day = datetime.now(LOCAL_TIME).date() + timedelta(days=1)
    while day.weekday() >= 5:
        day += timedelta(days=1)
    sessions = [dict(row=i, start=i*(60 // STEP)) for i in range(SESSIONS)]
    if team:
        pools = [[i for i,member in enumerate(team) if member["type"] == stage] for stage in ("HR","TR")]
        pools = [pool for pool in pools if pool]
        for index, session in enumerate(sessions):
            pool = pools[index % len(pools)]
            row = pool[(index // len(pools)) % len(pool)]
            session.update(row=row, email=team[row]["email"], type=team[row]["type"])
    return InterviewLoopModel(candidate_id=candidate_id, day=day.isoformat(),
                              sessions=sessions,
                              booked=False, version=1)


async def prepare(db: AsyncSession, candidate_id: str | None, admin_email: str):
    eligible = select(CandidateModel.id).where(
        CandidateModel.pipeline_stage.in_(["Interview", "Onsite"]) |
        (CandidateModel.pipeline_stage.is_(None) & CandidateModel.status.in_(["selected", "interview_completed"])))
    if candidate_id is not None:
        eligible = eligible.where(CandidateModel.id == candidate_id)
    ids = list(await db.scalars(eligible))
    scope = select(InterviewLoopModel)
    if candidate_id is not None:
        scope = scope.where(InterviewLoopModel.candidate_id == candidate_id)
    missing = set(ids) - set(await db.scalars(scope.with_only_columns(InterviewLoopModel.candidate_id)))
    if missing:
        from sqlalchemy.dialects.postgresql import insert as pg_insert
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert
        insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
        new_jobs = dict((await db.execute(select(CandidateModel.id, CandidateModel.job_id)
            .where(CandidateModel.id.in_(missing)))).all())
        new_teams = await assignment_map(db, list(set(new_jobs.values()) - {None}))
        plans = [new_plan(key, new_teams.get(job, [])) for key, job in new_jobs.items()]
        if plans:
            await db.execute(insert(InterviewLoopModel).on_conflict_do_nothing(index_elements=["candidate_id"]),
                [dict(candidate_id=p.candidate_id, day=p.day, sessions=p.sessions, booked=False, version=1)
                 for p in plans])
    rows = list(await db.scalars(scope.order_by(InterviewLoopModel.day, InterviewLoopModel.candidate_id)))
    job_ids = dict((await db.execute(select(CandidateModel.id, CandidateModel.job_id)
                   .where(CandidateModel.id.in_([r.candidate_id for r in rows])))).all())
    teams = await assignment_map(db, list(set(job_ids.values()) - {None}))
    emails = {member["email"] for team in teams.values() for member in team}
    availability_rows = list(await db.scalars(select(RecruiterAvailabilityModel).where(
        RecruiterAvailabilityModel.email.in_(emails)
    ))) if emails else []
    by_email = {}
    for item in availability_rows:
        by_email.setdefault(item.email, []).append(item)
    busy_blocks = []
    for loop in rows:
        team = teams.get(job_ids.get(loop.candidate_id), [])
        for member in panel_for(team):
            for item in by_email.get(member.get("email", ""), []):
                busy_blocks.extend(expand_busy_time(
                    item,
                    plan_day=loop.day,
                    display_timezone=ZONE,
                    resource=member["resource"],
                ))
    return {
        "items": [serialize(row, teams.get(job_ids.get(row.candidate_id), [])) for row in rows],
        "policy": POLICY,
        "blocks": BLOCKS,
        "adminMissing": await admin_connections(db, admin_email),
        "availability": busy_blocks,
    }


async def edit(db: AsyncSession, key: str, body: LoopEdit, *, proposed_day: str | None = None,
               host_resource: int | None = None, hold_reservations: bool = False):
    loop = await db.get(InterviewLoopModel, key)
    if not loop:
        raise HTTPException(404, "Interview loop not found.")
    if loop.booked and not body.booked and not body.confirmCancellation:
        raise HTTPException(409, "Confirm cancellation before reopening this booking.")
    if not loop.booked and not body.booked and not body.detachZoom and any(
            slot.get("pendingZoom") for slot in loop.sessions):
        raise HTTPException(409, "Retry booking or detach the saved Zoom meetings before editing.")
    day = proposed_day or loop.day
    candidate = await db.get(CandidateModel, key)
    job_id = candidate.job_id if candidate else None
    team = (await assignment_map(db, [job_id])).get(job_id, []) if job_id else []
    panel = panel_for(team)
    busy_by_resource = {}
    if team:
        availability_rows = list(await db.scalars(select(RecruiterAvailabilityModel).where(
            RecruiterAvailabilityModel.email.in_({member["email"] for member in team})
        )))
        for member in panel:
            busy_by_resource[member["resource"]] = [
                block
                for item in availability_rows
                if item.email == member["email"]
                for block in expand_busy_time(
                    item,
                    plan_day=day,
                    display_timezone=ZONE,
                    resource=member["resource"],
                )
            ]
    if any(s.row >= len(panel) for s in body.sessions):
        raise HTTPException(409, "The interview team changed. Refresh this plan.")
    sessions = [s.model_dump() for s in body.sessions]
    if (hold_reservations or body.confirmManualCancellation) and sessions != projected_sessions(loop, team):
        raise HTTPException(409, "Finish cancellation before moving any sessions.")
    if not loop.booked:
        previous = projected_sessions(loop, team)
        for slot, old in zip(sessions, previous):
            host = panel[slot["row"]]
            if host["missingConnections"] and (body.booked or slot != old):
                raise HTTPException(409, "Assign a connected interviewer or refresh the timeline.")
    if loop.booked and body.booked and sessions != projected_sessions(loop, team):
        raise HTTPException(409, "Reopen this booking before editing it.")
    if body.booked and date.fromisoformat(day) < datetime.now(LOCAL_TIME).date():
        raise HTTPException(409, "This interview day has passed.")
    if body.booked:
        times = set()
        for s in body.sessions:
            cells = set(range(s.start, s.start + CELLS))
            blocked = any(
                cells.intersection(range(block["start"], block["start"] + block["length"]))
                for block in busy_by_resource.get(panel[s.row]["resource"], [])
            )
            if cells & times or blocked:
                raise HTTPException(409, "Resolve the scheduling conflicts before booking.")
            times.update(cells)
    if team:
        for s in sessions:
            s.update(email=team[s["row"]]["email"], type=team[s["row"]]["type"], name=team[s["row"]]["name"])
    changed = await db.execute(update(InterviewLoopModel).where(
        InterviewLoopModel.candidate_id == key, InterviewLoopModel.version == body.version
    ).values(day=day, sessions=sessions, booked=body.booked, version=body.version + 1))
    if not changed.rowcount:
        raise HTTPException(409, "This plan changed. Review the refreshed schedule.")
    # Reopening holds the original reservations until external cancellations finish.
    if not hold_reservations:
        await db.execute(delete(InterviewReservationModel).where(InterviewReservationModel.candidate_id == key))
    if body.booked:
        db.add_all([InterviewReservationModel(day=day, interviewer=resource,
                    quarter=q, candidate_id=key) for s in body.sessions
                    for resource in (panel[s.row]["resource"], host_resource) if resource is not None
                    for q in range(s.start, s.start + CELLS)])
    try:
        await db.flush()
    except IntegrityError:
        raise HTTPException(409, "The organizer or interviewer is already booked. Pick another slot.")
    await db.refresh(loop)
    return serialize(loop, team)
