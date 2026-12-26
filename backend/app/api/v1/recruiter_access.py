import asyncio
import logging
import time
from datetime import date, datetime, time as datetime_time, timedelta, timezone
from hashlib import sha256
from typing import Literal, NamedTuple
from unicodedata import normalize
from uuid import uuid4
from weakref import WeakValueDictionary
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import jwt
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import load_only, defer
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_hr
from app.api.v1.candidates.decisions import Scorecard, save
from app.schemas.auth import AccountSetup
from app.core.config import get_settings
from app.db.models.recruitment import (
    CandidateModel, CandidateScreeningAssessmentModel, InterviewLoopModel, JobPostingModel,
    RecruiterAssignmentModel as Assignment,
    RecruiterAvailabilityCheckModel as AvailabilityCheck,
    RecruiterAvailabilityModel as Availability,
    RecruiterAvailabilityNotificationModel as AvailabilityNotification,
    RecruiterQuestionSetModel as QuestionSet,
    RecruiterDecisionModel, RecruiterInviteModel as Invite, RecruiterNoticeModel as Notice, UserModel,
)
from app.db.session import get_db_session
from app.services.ai_orchestration import extract_text_from_uploaded_document
from app.services.recruiter_availability import (
    add_availability_notification,
    minutes_from_time,
    serialize_availability,
)
from app.services.interview_loops import projected_sessions, session_key, zoom_access
from app.services.recruiter_assignments import assignment_map
from app.services.recruiter_notifications import deliver_queued, digest
from app.services.storage.supabase_storage import read_application_resume
from app.utils.security import hash_account_password, password_work
from ai.pipelines.recruiter_questions import UnverifiedQuestions, generate_recruiter_questions, suggested_questions
from ai.providers.candidate_evaluation import OpenRouterError

router = APIRouter(prefix="/recruiter-access", tags=["recruiter access"])
bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger(__name__)


async def recruiter(credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                    db: AsyncSession = Depends(get_db_session)):
    settings = get_settings()
    try:
        claims = jwt.decode(credentials.credentials if credentials else "", settings.jwt_secret_key,
                            algorithms=[settings.jwt_algorithm], issuer=settings.jwt_issuer,
                            audience=settings.jwt_audience, options={"require": ["iat","exp"]})
        if claims.get("type") != "recruiter_access":
            raise ValueError()
        user = await db.get(UserModel, int(claims["user_id"]))
        if not user or user.email != claims["email"] or user.role not in {"hr", "tr", "recruiter"}:
            raise ValueError()
    except (jwt.InvalidTokenError, KeyError, ValueError, TypeError):
        raise HTTPException(401, "Sign in to your recruiter account.")
    return user.email.lower()




class BusyTimeInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    kind: Literal["once", "weekly"]
    day: date | None = None
    weekday: int | None = Field(default=None, ge=0, le=6)
    startTime: datetime_time
    endTime: datetime_time
    timezone: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=120)

    @model_validator(mode="after")
    def validate_busy_time(self):
        try:
            ZoneInfo(self.timezone)
        except ZoneInfoNotFoundError as exc:
            raise ValueError("Choose a valid IANA timezone.") from exc
        if self.kind == "once" and (self.day is None or self.weekday is not None):
            raise ValueError("One-time busy time requires a date only.")
        if self.kind == "weekly" and (self.weekday is None or self.day is not None):
            raise ValueError("Weekly busy time requires a weekday only.")
        if self.startTime >= self.endTime:
            raise ValueError("End time must be after start time.")
        if any(t.second or t.microsecond or t.minute % 15 for t in (self.startTime, self.endTime)):
            raise ValueError("Busy times must use 15-minute increments.")
        return self


class AvailabilityNotificationRead(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/setup")
async def setup(body: AccountSetup, db: AsyncSession = Depends(get_db_session)):
    invite = await db.scalar(select(Invite).where(Invite.digest == digest(body.token)))
    if not invite or not await db.scalar(select(Assignment.job_id).where(Assignment.email == invite.email).limit(1)):
        raise HTTPException(410, "This setup link is no longer available. Contact the role administrator.")
    email = invite.email
    await db.commit()
    encoded = await password_work(hash_account_password, body.password)
    used = await db.execute(delete(Invite).where(Invite.digest == digest(body.token), Invite.expires > int(time.time())))
    if not used.rowcount or await db.scalar(select(UserModel.id).where(func.lower(UserModel.email) == email)):
        raise HTTPException(410, "This setup link is no longer available.")
    db.add(UserModel(email=email, role="recruiter", password_hash=encoded))
    await db.commit()
    return {"email": email}


async def _confirm_availability(db: AsyncSession, email: str) -> None:
    check = await db.get(AvailabilityCheck, email)
    now = datetime.now(timezone.utc)
    if check:
        check.confirmed_at = now
    else:
        db.add(AvailabilityCheck(email=email, confirmed_at=now))


def _availability_values(body: BusyTimeInput) -> dict:
    return {
        "kind": body.kind,
        "day": body.day.isoformat() if body.day else None,
        "weekday": body.weekday,
        "start_minute": minutes_from_time(body.startTime),
        "end_minute": minutes_from_time(body.endTime),
        "timezone": body.timezone,
        "label": body.label,
    }


@router.get("/availability")
async def get_availability(email: str = Depends(recruiter), db: AsyncSession = Depends(get_db_session)):
    rows = list(await db.scalars(select(Availability).where(Availability.email == email).order_by(
        Availability.kind, Availability.weekday, Availability.day, Availability.start_minute
    )))
    check = await db.get(AvailabilityCheck, email)
    confirmed_at = check.confirmed_at if check else None
    if confirmed_at and confirmed_at.tzinfo is None:
        confirmed_at = confirmed_at.replace(tzinfo=timezone.utc)
    needs_update = confirmed_at is None or confirmed_at < datetime.now(timezone.utc) - timedelta(days=7)
    return {
        "items": [serialize_availability(row) for row in rows],
        "needsUpdate": needs_update,
        "confirmedAt": confirmed_at.isoformat() if confirmed_at else None,
    }


@router.post("/availability")
async def add_busy_time(body: BusyTimeInput, email: str = Depends(recruiter),
                        db: AsyncSession = Depends(get_db_session)):
    item = Availability(id=str(uuid4()), email=email, **_availability_values(body))
    db.add(item)
    await _confirm_availability(db, email)
    add_availability_notification(db, email, "added", body.label)
    await db.flush()
    return serialize_availability(item)


@router.put("/availability/{item_id}")
async def update_busy_time(item_id: str, body: BusyTimeInput, email: str = Depends(recruiter),
                           db: AsyncSession = Depends(get_db_session)):
    item = await db.scalar(select(Availability).where(Availability.id == item_id, Availability.email == email))
    if item is None:
        raise HTTPException(404, "Busy time not found.")
    for key, value in _availability_values(body).items():
        setattr(item, key, value)
    await _confirm_availability(db, email)
    add_availability_notification(db, email, "updated", body.label)
    await db.flush()
    return serialize_availability(item)


@router.delete("/availability/{item_id}")
async def delete_busy_time(item_id: str, email: str = Depends(recruiter),
                           db: AsyncSession = Depends(get_db_session)):
    item = await db.scalar(select(Availability).where(Availability.id == item_id, Availability.email == email))
    if item is None:
        raise HTTPException(404, "Busy time not found.")
    add_availability_notification(db, email, "removed", item.label)
    await db.delete(item)
    await _confirm_availability(db, email)
    return {"deleted": True}


@router.post("/availability/confirm")
async def confirm_availability(email: str = Depends(recruiter), db: AsyncSession = Depends(get_db_session)):
    await _confirm_availability(db, email)
    return {"confirmed": True}


@router.get("/availability/notifications", dependencies=[Depends(require_hr)])
async def availability_notifications(db: AsyncSession = Depends(get_db_session)):
    rows = await db.scalars(select(AvailabilityNotification).where(
        AvailabilityNotification.read_at.is_(None)
    ).order_by(AvailabilityNotification.occurred_at.desc()).limit(50))
    rows = list(rows)
    names = dict((await db.execute(select(Assignment.email, func.min(Assignment.name))
                 .where(Assignment.email.in_({r.email for r in rows})).group_by(Assignment.email))).all()) if rows else {}
    result = []
    for row in rows:
        result.append({
            "id": row.id,
            "email": row.email,
            "name": names.get(row.email, row.email),
            "action": row.action,
            "label": row.label,
            "occurredAt": row.occurred_at.isoformat(),
        })
    return result


@router.post("/availability/notifications/read", dependencies=[Depends(require_hr)])
async def mark_availability_notifications_read(
    body: AvailabilityNotificationRead,
    db: AsyncSession = Depends(get_db_session),
):
    await db.execute(update(AvailabilityNotification).where(
        AvailabilityNotification.id.in_(body.ids),
        AvailabilityNotification.read_at.is_(None),
    ).values(read_at=datetime.now(timezone.utc)))
    return {"markedRead": len(body.ids)}


@router.post("/candidates/{candidate_id}/sessions/{key}/start")
async def start_zoom_session(candidate_id: str, key: str, email: str = Depends(recruiter),
                             db: AsyncSession = Depends(get_db_session)):
    candidate = await db.get(CandidateModel, candidate_id)
    loop = await db.get(InterviewLoopModel, candidate_id)
    if not candidate or not loop or not loop.booked:
        raise HTTPException(404, "This session is no longer booked.")
    index = next((i for i, s in enumerate(loop.sessions) if s.get("zoomJoinUrl")
                  and session_key(candidate_id, loop.day, s) == key), None)
    if index is None:
        raise HTTPException(404, "The schedule changed. Refresh your assignments.")
    slot = loop.sessions[index]
    if slot.get("email") != email or not await db.get(Assignment, (candidate.job_id, email, slot["type"])):
        raise HTTPException(403, "Only the assigned interviewer can start this session.")
    access = zoom_access(loop.day, slot)
    if access == "upcoming":
        raise HTTPException(409, "You can start five minutes before the scheduled time.")
    if access == "ended":
        raise HTTPException(409, "This session has ended.")
    if access == "waiting":
        sessions = list(loop.sessions)
        sessions[index] = dict(slot, startedAt=datetime.now(timezone.utc).isoformat())
        # A simultaneous cancellation or rebooking must invalidate this start.
        changed = await db.execute(update(InterviewLoopModel).where(
            InterviewLoopModel.candidate_id == candidate_id, InterviewLoopModel.booked.is_(True),
            InterviewLoopModel.version == loop.version
        ).values(sessions=sessions, version=loop.version+1))
        if changed.rowcount != 1:
            raise HTTPException(409, "The schedule changed. Refresh your assignments.")
        await db.commit()
    return {"zoomJoinUrl": slot["zoomJoinUrl"]}


@router.get("/candidates/{candidate_id}/rooms")
async def candidate_rooms(candidate_id: str, email: str = Depends(recruiter), db: AsyncSession = Depends(get_db_session)):
    from app.services.meeting_scheduler_service import list_meetings_for_candidate
    candidate = await db.get(CandidateModel, candidate_id)
    stages = set(await db.scalars(select(Assignment.type).where(Assignment.job_id == candidate.job_id, Assignment.email == email))) if candidate else set()
    if not stages:
        raise HTTPException(403, "This candidate requires a current assignment.")
    loop = await db.get(InterviewLoopModel, candidate_id)
    owned = {f"loop-{candidate_id}-{loop.day}-{i}" for i,slot in enumerate(loop.sessions)
             if slot.get("email") == email and slot.get("type") in stages} if loop and loop.booked else set()
    return [m for m in await list_meetings_for_candidate(db, candidate_id=candidate_id)
            if m["meetingStatus"] in {"scheduled","live"} and (m["id"] in owned if m["id"].startswith("loop-") else m["interviewType"].upper() in stages)]


@router.get("/candidates/{candidate_id}/evaluation")
async def evaluation_status(candidate_id: str, email: str = Depends(recruiter), db=Depends(get_db_session)):
    assessment = CandidateScreeningAssessmentModel
    status = await db.scalar(select(assessment.status).join(CandidateModel,
        (CandidateModel.id == assessment.candidate_id) & (CandidateModel.job_id == assessment.job_id))
        .where(assessment.candidate_id == candidate_id,
               assessment.job_id.in_(select(Assignment.job_id).where(Assignment.email == email))))
    if not status:
        raise HTTPException(404, "Assessment unavailable")
    return {"status": status}


@router.get("/workspace")
async def workspace(email: str = Depends(recruiter), db: AsyncSession = Depends(get_db_session)):
    assigned_job_ids = select(Assignment.job_id).where(Assignment.email == email)
    jobs = list(await db.scalars(select(JobPostingModel).options(load_only(
        JobPostingModel.id, JobPostingModel.title, JobPostingModel.location, JobPostingModel.department))
        .where(JobPostingModel.id.in_(assigned_job_ids))
        .order_by(JobPostingModel.title, JobPostingModel.id)))
    ids = [j.id for j in jobs]
    teams = await assignment_map(db, ids)
    result = {}
    for job in jobs:
        team = teams.get(job.id, [])
        result[job.id] = dict(id=job.id, title=job.title, location=job.location, department=job.department,
                              assignments=[r for r in team if r["email"] == email],
                              team=team, candidates=[])
    candidates = list(await db.scalars(select(CandidateModel).options(load_only(
        CandidateModel.id, CandidateModel.job_id, CandidateModel.candidate_name,
        CandidateModel.pipeline_stage, CandidateModel.status)).where(CandidateModel.job_id.in_(ids))
                          .order_by(CandidateModel.candidate_name)))
    candidate_ids = [c.id for c in candidates]
    loops = {l.candidate_id:l for l in await db.scalars(select(InterviewLoopModel).where(
        InterviewLoopModel.candidate_id.in_(candidate_ids)))}
    assessments = {
        (assessment.candidate_id, assessment.job_id): assessment
        for assessment in await db.scalars(
            select(CandidateScreeningAssessmentModel).options(defer(CandidateScreeningAssessmentModel.questions),
                defer(CandidateScreeningAssessmentModel.answers)).where(
                CandidateScreeningAssessmentModel.candidate_id.in_(candidate_ids),
                CandidateScreeningAssessmentModel.status.in_(
                    {"evaluating", "completed"}
                ),
            )
        )
    }
    cards = {(c.candidate_id,c.kind):c.content for c in await db.scalars(select(RecruiterDecisionModel).where(
        RecruiterDecisionModel.candidate_id.in_(candidate_ids), RecruiterDecisionModel.author == email))}
    for candidate in candidates:
        job = result[candidate.job_id]
        team = teams.get(candidate.job_id, [])
        loop = loops.get(candidate.id)
        assessment = assessments.get((candidate.id, candidate.job_id))
        slots = []
        if loop:
            for index, s in enumerate(projected_sessions(loop, team)):
                owner = team[s["row"]] if team else {"type": "Interview", "name": "Unassigned"}
                stored = loop.sessions[index]
                mine = owner.get("email") == email and (not loop.booked or
                        (stored.get("email") == email and stored.get("type") == owner["type"]))
                slot = dict(type=owner["type"], name=owner["name"], day=loop.day,
                            booked=loop.booked, start=s["start"], mine=mine)
                if mine and loop.booked and stored.get("zoomJoinUrl"):
                    slot["sessionKey"] = session_key(candidate.id, loop.day, stored)
                    slot["started"] = bool(stored.get("startedAt"))
                slots.append(slot)
        job["candidates"].append(dict(id=candidate.id, name=candidate.candidate_name,
            stage=candidate.pipeline_stage or candidate.status, sessions=slots,
            screeningScorecard=(
                dict(
                    candidateId=candidate.id,
                    jobId=candidate.job_id,
                    jobTitle=job["title"],
                    status=assessment.status,
                    scorecard=assessment.scorecard,
                    analysis=assessment.ai_analysis,
                    evaluationError=assessment.evaluation_error,
                    proctorSignals=assessment.proctor_signals or [],
                    completedAt=assessment.completed_at.isoformat() if assessment.completed_at else None,
                )
                if assessment
                else None
            ),
            feedback={r["type"]:cards.get((candidate.id,"scorecard-"+r["type"])) for r in job["assignments"]}))
    return list(result.values())


class AssignedResume(NamedTuple):
    job_id: str
    title: str
    description: str
    stage: Literal["HR", "TR"]
    name: str
    content: bytes


async def _assigned_resume(candidate_id: str, stage: Literal["HR", "TR"],
                           email: str = Depends(recruiter), db: AsyncSession = Depends(get_db_session)) -> AssignedResume:
    row = (await db.execute(
        select(JobPostingModel.id, JobPostingModel.title, JobPostingModel.jd_text, CandidateModel.resume_file_url)
        .select_from(JobPostingModel)
        .join(CandidateModel, CandidateModel.job_id == JobPostingModel.id)
        .join(Assignment, Assignment.job_id == JobPostingModel.id)
        .where(CandidateModel.id == candidate_id, Assignment.email == email, Assignment.type == stage)
    )).first()
    if not row:
        raise HTTPException(403, "This candidate and interview stage require a current assignment.")
    job_id, title, description, url = row
    if not url:
        raise HTTPException(404, "There is no resume attached to this application.")
    # Release the read transaction before waiting on storage and model requests.
    await db.commit()
    try:
        name, content = await asyncio.to_thread(read_application_resume, job_id, candidate_id, url)
    except (FileNotFoundError, ValueError):
        raise HTTPException(404, "The resume file is unavailable for this application.")
    except OSError as exc:
        logger.warning("Recruiter resume could not be retrieved (%s)", type(exc).__name__)
        raise HTTPException(503, "Could not load the resume. Try again.")
    return AssignedResume(job_id, title, description or "", stage, name, content)


@router.get("/candidates/{candidate_id}/resume")
async def assigned_resume(source: AssignedResume = Depends(_assigned_resume)):
    if source.name.lower().endswith(".txt"):
        content = extract_text_from_uploaded_document(content=source.content, filename=source.name, content_type=None)
        return Response(content, media_type="text/plain", headers={"Cache-Control": "no-store"})
    return Response(source.content, media_type="application/pdf", headers={"Cache-Control": "no-store"})


_question_locks: WeakValueDictionary[tuple[str, str], asyncio.Lock] = WeakValueDictionary()


def _question_response(saved: QuestionSet, text: str) -> dict:
    result = {"questions": saved.questions, "resumeText": text}
    if saved.fallback_reason:
        result["fallbackReason"] = saved.fallback_reason
    return result


@router.post("/candidates/{candidate_id}/questions")
async def interview_questions(
    candidate_id: str, response: Response, regenerate: bool = False,
    source: AssignedResume = Depends(_assigned_resume), email: str = Depends(recruiter),
    db: AsyncSession = Depends(get_db_session),
):
    text = await asyncio.to_thread(
        extract_text_from_uploaded_document, content=source.content, filename=source.name, content_type=None
    )
    if not text.strip():
        raise HTTPException(422, "This resume has no readable text. A text-based resume is needed for questions.")
    text = normalize("NFKC", text)
    response.headers["Cache-Control"] = "no-store"
    signature = sha256(("\0".join(("v2", source.job_id, source.title, source.description or "", source.stage, text))).encode()).hexdigest()
    key = (candidate_id, source.stage)
    # A quick Back and reopen can arrive while the first AI call is still running.
    async with _question_locks.setdefault(key, asyncio.Lock()):
        existing = await db.get(QuestionSet, key)
        saved = existing if existing and existing.source_hash == signature else None
        if saved and not regenerate:
            return _question_response(saved, text)
        previous = [item["question"] for item in saved.questions] if saved else []
        await db.commit()  # Don't hold a connection while waiting for the model.
        questions, reason = await _draft_questions(source, text, previous)

        # A candidate or assignment may have been removed during generation.
        active = await db.scalar(
            select(CandidateModel.id).join(Assignment, Assignment.job_id == CandidateModel.job_id)
            .where(CandidateModel.id == candidate_id, CandidateModel.job_id == source.job_id,
                   Assignment.email == email, Assignment.type == source.stage)
        )
        if not active:
            raise HTTPException(403, "This candidate and interview stage require a current assignment.")
        if reason and saved:
            return {**_question_response(saved, text), "regenerationFailed": True}
        if not questions:
            raise HTTPException(422, "No work or project descriptions could be verified in this resume.")

        if existing is None:
            existing = QuestionSet(candidate_id=candidate_id, stage=source.stage)
            db.add(existing)
        existing.source_hash = signature
        existing.questions = [item.model_dump() for item in questions]
        existing.fallback_reason = reason
        result = _question_response(existing, text)
        try:
            await db.commit()
        except IntegrityError:
            # Another worker may have inserted the same application/stage first.
            await db.rollback()
            winner = await db.get(QuestionSet, key)
            if winner is None or winner.source_hash != signature:
                raise
            return _question_response(winner, text)
        return result


async def _draft_questions(source: AssignedResume, text: str, previous: list[str]):
    try:
        questions = await asyncio.to_thread(
            generate_recruiter_questions, text, source.title, source.description, source.stage,
            previous=previous,
        )
        return questions, None
    except OpenRouterError as exc:
        if isinstance(exc, UnverifiedQuestions):
            reason = "unverified"
        elif "HTTP 429" in str(exc):
            reason = "rate_limit"
        elif any(code in str(exc) for code in ("API_KEY", "HTTP 401", "HTTP 402", "HTTP 403")):
            reason = "configuration"
        else:
            reason = "unavailable"
        logger.warning("Recruiter AI questions failed (stage=%s, reason=%s)", source.stage, reason)
        return ([] if previous else suggested_questions(text, source.stage)), reason


class StageScorecard(Scorecard):
    model_config = ConfigDict(extra="forbid")
    type: Literal["HR","TR"]


@router.put("/candidates/{candidate_id}/scorecard")
async def feedback(candidate_id: str, body: StageScorecard, email: str = Depends(recruiter),
                   db: AsyncSession = Depends(get_db_session)):
    candidate = await db.get(CandidateModel, candidate_id)
    owner = await db.get(Assignment, (candidate.job_id, email, body.type)) if candidate and candidate.job_id else None
    if not owner:
        raise HTTPException(403, "This candidate and interview stage require a current assignment.")
    if any(n < 1 or n > 5 for n in body.ratings):
        raise HTTPException(422, "Rate each competency from 1 to 5.")
    return await save(db, candidate_id, "scorecard-"+body.type, email, dict(**body.model_dump(), name=owner.name))


@router.get("/roles/{job_id}/delivery", dependencies=[Depends(require_hr)])
async def delivery(job_id: str, db: AsyncSession = Depends(get_db_session)):
    rows = await db.scalars(select(Notice).where(Notice.job_id == job_id).order_by(Notice.email))
    result = []
    for row in rows:
        invite = await db.get(Invite, row.email)
        state = "expired" if invite and invite.expires <= int(time.time()) and row.status == "sent" else row.status
        result.append(dict(email=row.email, status=state))
    return result


@router.post("/roles/{job_id}/retry", dependencies=[Depends(require_hr)])
async def retry(job_id: str, db: AsyncSession = Depends(get_db_session)):
    expired = select(Invite.email).where(Invite.expires <= int(time.time()))
    await db.execute(update(Notice).where(Notice.job_id == job_id, Notice.email.in_(expired),
                                          Notice.status == "sent").values(status="pending"))
    await db.commit()
    await deliver_queued(db, job_id)
    return await delivery(job_id, db)
