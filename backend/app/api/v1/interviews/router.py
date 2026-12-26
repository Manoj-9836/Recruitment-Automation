from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
import json
from fastapi.responses import StreamingResponse
from fastapi import Response, Header, APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, status
import logging
import jwt
from typing import Literal
from app.core.config import get_settings
from app.api.v1.coding.executor import evaluate_submission
from collections import defaultdict
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from pydantic import BaseModel, Field

from app.api.dependencies import (
    AuthenticatedPrincipal,
    decode_access_token,
    get_current_principal,
    require_hr,
)
from app.db.models.recruitment import CandidateModel, InterviewLoopModel, InterviewMeetingModel, JobPostingModel
from app.db.session import AsyncSessionLocal, get_db_session
from app.services import interview_booking, interview_loops, job_questions
from app.schemas.interviews import (
    InterviewListResponse,
    InterviewMeetingItem,
    MeetingAnalyticsRequest,
    MeetingDeleteResponse,
    MeetingWarningRequest,
    MeetingWarningResponse,
    ScheduleShortlistedRequest,
    ScheduleShortlistedResponse,
    ScheduleInterviewRequest,
    ShortlistedCandidateItem,
    ShortlistSummaryResponse,
    UpdateInterviewRequest,
)
from app.services.meeting_scheduler_service import (
    delete_interview_meeting,
    increment_fullscreen_warning,
    interview_meeting_to_dict,
    list_meetings,
    list_meetings_for_candidate,
    mark_meeting_status,
    save_meeting_analytics,
    shortlist_candidates_for_tr,
    update_interview_meeting,
)

router = APIRouter(prefix="/interviews", tags=["interviews"])

logger = logging.getLogger(__name__)

# In-memory signaling rooms for TR portal WebRTC handshake relay.
_signal_rooms: dict[str, list[tuple[WebSocket, str]]] = defaultdict(list)


async def _broadcast_room(meeting_id: str, payload: dict, *, exclude: WebSocket | None = None) -> None:
    stale: list[tuple[WebSocket, str]] = []
    for ws, _role in list(_signal_rooms.get(meeting_id, [])):
        if exclude is not None and ws is exclude:
            continue
        try:
            await asyncio.wait_for(ws.send_json(payload), timeout=5)
        except Exception:
            stale.append((ws, _role))

    if stale:
        room = _signal_rooms.get(meeting_id, [])
        _signal_rooms[meeting_id] = [item for item in room if item not in stale]

    if not _signal_rooms.get(meeting_id):
        _signal_rooms.pop(meeting_id, None)


async def _ensure_candidate_access(
    db: AsyncSession,
    principal: AuthenticatedPrincipal,
    candidate_id: str,
) -> None:
    if principal.role == "hr":
        return
    candidate = await db.get(CandidateModel, candidate_id)
    if (candidate is None or candidate.email != principal.email or
            (candidate_id != principal.subject_id and candidate.authorization_status not in
             {"authorized", "credentials_sent", "portal_accessed"})):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Candidate access denied")


async def _ensure_meeting_access(
    db: AsyncSession,
    principal: AuthenticatedPrincipal,
    meeting_id: str,
) -> None:
    if principal.role == "hr":
        return
    meeting = await db.get(InterviewMeetingModel, meeting_id)
    if meeting is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meeting not found")
    await _ensure_candidate_access(db, principal, meeting.candidate_id)


async def _host_room(db, meeting_id, token, *, materialize=False):
    from fastapi.security import HTTPAuthorizationCredentials
    from app.api.v1.recruiter_access import recruiter
    from app.db.models.recruitment import RecruiterAssignmentModel
    from app.services.meeting_scheduler_service import _booked_loop_calendar_items
    principal = decode_access_token(token)
    from app.api.dependencies import current_identity
    admin = principal and principal.role == "hr" and await current_identity(db, principal)
    email = None if admin else await recruiter(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token), db)
    row = await db.get(InterviewMeetingModel, meeting_id)
    owner = None
    if meeting_id.startswith("loop-"):
        try:
            candidate_id, year, month, day, index = meeting_id[5:].rsplit("-", 4)
            loop = await db.get(InterviewLoopModel, candidate_id)
            candidate = await db.get(CandidateModel, candidate_id)
            if not loop or not candidate or not loop.booked or loop.day != "-".join([year, month, day]):
                raise ValueError()
            slot = loop.sessions[int(index)]
            item = _booked_loop_calendar_items(loop, candidate)[int(index)]
            if item["id"] != meeting_id:
                raise ValueError()
        except (ValueError, IndexError):
            raise HTTPException(404, "Booked session not found")
        owner = slot.get("email")
        stage = slot.get("type", "").upper()
    elif row:
        candidate = await db.get(CandidateModel, row.candidate_id)
        stage = row.interview_type.upper()
    else:
        raise HTTPException(404, "Room not found")
    if not admin and (not candidate or (owner and owner.lower() != email) or not await db.get(
        RecruiterAssignmentModel, (candidate.job_id, email, stage))):
        raise HTTPException(403, "This interview requires its assigned host.")
    if not row and materialize:
        row = InterviewMeetingModel(id=meeting_id, candidate_id=candidate.id, candidate_name=candidate.candidate_name,
            candidate_email=candidate.email, job_role=candidate.job_role, title=item["title"], timezone=item["timezone"],
            interview_type="onsite", start_at=datetime.fromisoformat(item["startAt"]), end_at=datetime.fromisoformat(item["endAt"]))
        db.add(row)
        await db.flush()
    return row


@router.websocket("/ws/{meeting_id}/{participant}")
async def interview_signal_ws(websocket: WebSocket, meeting_id: str, participant: str) -> None:
    role = (participant or "candidate").strip().lower()
    if role not in {"candidate", "hr"}:
        role = "candidate"

    # Authenticate the first frame. Never put a reusable token in an access-log URL.
    await websocket.accept()
    try:
        first = await asyncio.wait_for(websocket.receive_json(), timeout=5)
        token = first["token"]
        if not isinstance(token, str) or len(token) > 4096:
            raise ValueError()
    except WebSocketDisconnect:
        return
    except (TimeoutError, ValueError, KeyError, TypeError):
        await websocket.close(code=4403)
        return
    async def authorize():
        async with AsyncSessionLocal() as db:
            if role == "hr":
                row = await _host_room(db, meeting_id, token)
            else:
                from app.api.dependencies import current_identity
                principal = decode_access_token(token)
                row = await db.get(InterviewMeetingModel, meeting_id)
                if not await current_identity(db, principal) or principal.role != "candidate" or not row:
                    raise HTTPException(403)
                await _ensure_candidate_access(db, principal, row.candidate_id)
                if meeting_id.startswith("loop-"):
                    loop = await db.get(InterviewLoopModel, row.candidate_id)
                    if not loop or not loop.booked or not meeting_id.startswith(f"loop-{row.candidate_id}-{loop.day}-"):
                        raise HTTPException(403)
            if not row or row.meeting_status != "live":
                raise HTTPException(409)

    try:
        await authorize()
        from app.core import coordination
        if get_settings().distributed:
            return await coordination.relay(websocket, meeting_id, role, authorize)
        room = _signal_rooms[meeting_id]
        if any(r == role for _, r in room):
            raise HTTPException(409)
        room.append((websocket, role))
        await websocket.send_json({"type": "participants", "iceServers": coordination.ice_servers(), "roles": [r for ws, r in room if ws is not websocket]})
        await _broadcast_room(meeting_id, {"type": "participant-joined", "role": role}, exclude=websocket)
        recheck = time.monotonic() + 30
        while True:
            remaining = recheck - time.monotonic()
            if remaining <= 0:
                await authorize()
                recheck = time.monotonic() + 30
                continue
            try:
                raw = await asyncio.wait_for(websocket.receive_text(), timeout=remaining)
            except TimeoutError:
                continue
            if len(raw) > 65536:
                await websocket.close(code=1009)
                return
            await _broadcast_room(meeting_id, {"type":"signal", "from":role, "payload":json.loads(raw)},
                                  exclude=websocket)
    except (HTTPException, ValueError):
        await websocket.close(code=4403)
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Interview signaling socket error for role=%s", role)
        try:
            await websocket.close(code=1011)
        except (RuntimeError, WebSocketDisconnect):
            pass
    finally:
        room = _signal_rooms.get(meeting_id, [])
        if any(ws is websocket for ws, _ in room):
            _signal_rooms[meeting_id] = [item for item in room if item[0] is not websocket]
            if not _signal_rooms[meeting_id]:
                _signal_rooms.pop(meeting_id, None)
            else:
                await _broadcast_room(meeting_id, {"type": "participant-left", "role": role})


@router.get("/health")
async def interviews_health() -> dict[str, str]:
    return {"module": "interviews", "status": "ok"}


@router.post("/loops/prepare")
async def prepare_interview_loops(candidateId: str | None = None, db: AsyncSession = Depends(get_db_session),
                                  principal: AuthenticatedPrincipal = Depends(require_hr)):
    return await interview_loops.prepare(db, candidateId, principal.email)


@router.post("/loops/{candidate_id}/suggest")
async def suggest_interview_loop(candidate_id: str, version: int, db: AsyncSession = Depends(get_db_session),
                                 principal: AuthenticatedPrincipal = Depends(require_hr)):
    return await interview_booking.suggest(db, candidate_id, version, principal.email)


# Keep a booking alive if a browser closes its progress stream mid-request.
_bookings: set[asyncio.Task] = set()


async def booking_stream(sessions, candidate_id, body, admin_email):
    events = asyncio.Queue()

    def report(stage, current, total):
        events.put_nowait({"stage": stage, "current": current, "total": total})

    async def run():
        try:
            # The request session can close before the stream is consumed.
            async with sessions() as session:
                result = await interview_booking.save(session, candidate_id, body, admin_email, progress=report)
            events.put_nowait({"result": result})
        except HTTPException as exc:
            events.put_nowait({"detail": exc.detail})
        except Exception:
            logger.exception("Interview booking interrupted")
            events.put_nowait({"detail": "Booking interrupted. Refresh the schedule before trying again."})
        finally:
            events.put_nowait(None)

    task = asyncio.create_task(run())
    _bookings.add(task)
    task.add_done_callback(_bookings.discard)
    while (event := await events.get()) is not None:
        yield json.dumps(event) + "\n"


@router.put("/loops/{candidate_id}")
async def edit_interview_loop(candidate_id: str, body: interview_loops.LoopEdit,
                              accept: str = Header(default="application/json"),
                              prefer: str = Header(""),
                              request_key: str | None = Header(None, alias="Idempotency-Key", max_length=128),
                              principal: AuthenticatedPrincipal = Depends(require_hr),
                              db: AsyncSession = Depends(get_db_session)):
    if body.booked and prefer == "respond-async":
        from app.services import operations
        import hashlib
        key = operations.identity("booking", principal.email, request_key)
        data = dict(candidate=candidate_id, body=body.model_dump(mode="json"))
        fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
        return await operations.enqueue(db, key, principal.email, fingerprint, data)
    if body.booked and accept == "application/x-ndjson":
        sessions = async_sessionmaker(db.bind, expire_on_commit=False, autoflush=False)
        return StreamingResponse(booking_stream(sessions, candidate_id, body, principal.email),
                                 media_type=accept, headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
    return await interview_booking.save(db, candidate_id, body, principal.email)


@router.post("/candidate/{candidate_id}/onsite-plan")
async def get_my_onsite_plan(
    candidate_id: str,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
):
    await _ensure_candidate_access(db, principal, candidate_id)
    loop = await db.get(InterviewLoopModel, candidate_id)
    if not loop or not loop.booked:
        return None
    # Return only the actual hosts, without contact details, grants or calendar IDs.
    return dict(candidateId=candidate_id, day=loop.day, timezone=interview_loops.ZONE,
                booked=True, version=loop.version,
                panel=[dict(name=s.get("name", "Interviewer"), type=s.get("type", "Interview"),
                            resource=i) for i, s in enumerate(loop.sessions)],
                sessions=[dict(row=i, start=s["start"]) for i, s in enumerate(loop.sessions)])


@router.get("", response_model=InterviewListResponse, dependencies=[Depends(require_hr)])
async def get_interviews(start: datetime | None = None, end: datetime | None = None,
                         db: AsyncSession = Depends(get_db_session)) -> InterviewListResponse:
    if any(d and not d.tzinfo for d in (start, end)) or (start and end and end <= start):
        raise HTTPException(422, "Provide a valid interval with time zones.")
    items = await list_meetings(db, start, end)
    return InterviewListResponse(items=[InterviewMeetingItem(**i) for i in items])


@router.post("/schedule", response_model=InterviewMeetingItem, dependencies=[Depends(require_hr)])
async def schedule_interview(
    body: ScheduleInterviewRequest,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    raise HTTPException(409, "Use Interviews to check assigned interviewers and book the timeline.")


@router.get("/candidate/{candidate_id}", response_model=InterviewListResponse)
async def get_interviews_for_candidate(
    candidate_id: str,
    response: Response,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> InterviewListResponse:
    await _ensure_candidate_access(db, principal, candidate_id)
    response.headers["Cache-Control"] = "private, no-store"
    items = await list_meetings_for_candidate(db, candidate_id=candidate_id)
    return InterviewListResponse(items=[InterviewMeetingItem(**i) for i in items])


@router.get(
    "/shortlisted-summary",
    response_model=ShortlistSummaryResponse,
    dependencies=[Depends(require_hr)],
)
async def get_shortlisted_summary(
    threshold: int = 85,
    db: AsyncSession = Depends(get_db_session),
) -> ShortlistSummaryResponse:
    items = await shortlist_candidates_for_tr(db, threshold=threshold)
    return ShortlistSummaryResponse(
        count=len(items),
        threshold=threshold,
        items=[ShortlistedCandidateItem(**item) for item in items],
    )


@router.post(
    "/schedule-shortlisted",
    response_model=ScheduleShortlistedResponse,
    dependencies=[Depends(require_hr)],
)
async def schedule_shortlisted_tr_interviews(
    body: ScheduleShortlistedRequest,
    db: AsyncSession = Depends(get_db_session),
) -> ScheduleShortlistedResponse:
    raise HTTPException(409, "Use Interviews to check assigned interviewers and book the timeline.")


def _require_standalone(meeting_id: str):
    if meeting_id.startswith("loop-"):
        raise HTTPException(409, "Use the interview timeline to change or cancel a booked session.")


@router.delete(
    "/{meeting_id}",
    response_model=MeetingDeleteResponse,
    dependencies=[Depends(require_hr)],
)
async def delete_interview(
    meeting_id: str,
    db: AsyncSession = Depends(get_db_session),
) -> MeetingDeleteResponse:
    _require_standalone(meeting_id)
    try:
        await delete_interview_meeting(db, meeting_id=meeting_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return MeetingDeleteResponse()


@router.patch(
    "/{meeting_id}",
    response_model=InterviewMeetingItem,
    dependencies=[Depends(require_hr)],
)
async def patch_interview(
    meeting_id: str,
    body: UpdateInterviewRequest,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    _require_standalone(meeting_id)
    try:
        row = await update_interview_meeting(
            db,
            meeting_id=meeting_id,
            start_iso=body.startAt,
            end_iso=body.endAt,
            tz_name=body.timezone,
        )
    except ValueError as exc:
        code = status.HTTP_404_NOT_FOUND if "not found" in str(exc).lower() else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=code, detail=str(exc)) from exc

    return InterviewMeetingItem(**interview_meeting_to_dict(row))


@router.post("/{meeting_id}/start", response_model=InterviewMeetingItem)
async def start_meeting(
    meeting_id: str,
    authorization: str = Header(default=""),
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    room = await _host_room(db, meeting_id, authorization.removeprefix("Bearer "), materialize=True)
    if not room or room.meeting_status in {"cancelled", "completed"}:
        raise HTTPException(409, "This interview room has closed.")
    try:
        row = await mark_meeting_status(db, meeting_id=meeting_id, status_value="live")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return InterviewMeetingItem(**interview_meeting_to_dict(row))


class HostNotes(BaseModel):
    notes: str = Field(default="", max_length=12000)


@router.post("/{meeting_id}/complete", response_model=InterviewMeetingItem)
async def complete_meeting(
    meeting_id: str,
    body: HostNotes | None = None,
    authorization: str = Header(default=""),
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    room = await _host_room(db, meeting_id, authorization.removeprefix("Bearer "), materialize=False)
    if not room or room.meeting_status in {"cancelled", "completed"}:
        raise HTTPException(409, "This interview room has closed.")
    if body:
        room.analytics_payload = {**(room.analytics_payload or {}), "hostNotes": body.notes}
    try:
        row = await mark_meeting_status(db, meeting_id=meeting_id, status_value="completed")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return InterviewMeetingItem(**interview_meeting_to_dict(row))


@router.post("/{meeting_id}/warnings", response_model=MeetingWarningResponse)
async def report_warning(
    meeting_id: str,
    body: MeetingWarningRequest,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> MeetingWarningResponse:
    _ = body
    await _ensure_meeting_access(db, principal, meeting_id)
    try:
        row = await increment_fullscreen_warning(db, meeting_id=meeting_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return MeetingWarningResponse(meetingId=row.id, fullscreenWarnings=row.fullscreen_warnings)


@router.post("/{meeting_id}/analytics", response_model=InterviewMeetingItem)
async def update_meeting_analytics(
    meeting_id: str,
    body: MeetingAnalyticsRequest,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    await _ensure_meeting_access(db, principal, meeting_id)
    if principal.role != "hr":
        raise HTTPException(403, "Only the hiring team can record scores.")
    try:
        row = await save_meeting_analytics(
            db,
            meeting_id=meeting_id,
            source="admin",
            confidence_score=body.confidenceScore,
            eye_contact_score=body.eyeContactScore,
            final_score=body.finalScore,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return InterviewMeetingItem(**interview_meeting_to_dict(row))


from app.db.models.recruitment import WorkItem
from sqlalchemy.exc import IntegrityError


def attempt_key(candidate, job, index):
    return f"attempt:{candidate}:{job}:{index}"


class RoundQuestionsRequest(BaseModel):
    jobId: str
    roundName: str
    candidateId: str | None = None


@router.post("/round-questions")
@router.post("/generate-questions", include_in_schema=False)
async def load_round_questions(
    body: RoundQuestionsRequest,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
):
    candidate_id = body.candidateId or principal.subject_id
    await _ensure_candidate_access(db, principal, candidate_id)
    candidate = await db.get(CandidateModel, candidate_id)
    if (principal.role != "candidate" or not candidate or candidate.email != principal.email
            or candidate.job_id != body.jobId or candidate.status != "selected"
            or candidate.pipeline_stage == "Archived"):
        raise HTTPException(403, "This round is not available for your application.")
    job = await db.get(JobPostingModel, body.jobId)
    if not job:
        raise HTTPException(404, "Job not found")
    await job_questions.serialize_change(db, job, starting=True)
    if not job.is_active or body.roundName not in job_questions.round_names(job):
        raise HTTPException(409, "This round is not available for this role.")
    items = job_questions.timed_questions(job, candidate_id, body.roundName)
    index = job_questions.round_names(job).index(body.roundName)
    from sqlalchemy import select
    if await db.scalar(select(RoundScoreModel.id).where(
            RoundScoreModel.candidate_id == candidate_id, RoundScoreModel.job_id == job.id,
            RoundScoreModel.round_index == index)):
        raise HTTPException(409, "This round has already been submitted.")
    key = attempt_key(candidate_id, job.id, index)
    attempt = await db.get(WorkItem, key)
    if not attempt:
        duration = 2400 if job_questions.round_key(body.roundName) == "coding" else {
            "Aptitude Round":1800, "Reasoning / Mental Ability":1500, "Verbal Round":900,
        }.get(body.roundName, 1200)
        attempt = WorkItem(key=key, kind="attempt", due=None,
                           payload={"expires": int(time.time()) + duration, "ticket": uuid4().hex})
        db.add(attempt)
    if attempt.payload["expires"] <= time.time():
        raise HTTPException(409, "This attempt expired. Request a retake from the hiring team.")
    if job_questions.round_key(body.roundName) != "coding":
        result = {"questions": [{"id": q["id"], "question": q["prompt"], "options": q["options"]} for q in items]}
    else:
        ticket = attempt.payload["ticket"]
        result = {"codingTicket": ticket, "questions": [{
            "id": q["id"], "type": "coding", "problem_title": q["title"],
            "question": q["prompt"], "problem_description": q["prompt"],
            "boilerplate": q.get("starter_code", ""), "solution_language": "python", "test_cases": q["test_cases"][:1] if len(q["test_cases"]) > 1 else [],
        } for q in items]}
    result["expiresAt"] = attempt.payload["expires"]
    result["remainingSeconds"] = max(0, attempt.payload["expires"] - int(time.time()))
    await db.commit()
    return result


@router.get("/{meeting_id}/resume-questions")
async def generate_resume_questions_for_meeting(
    meeting_id: str,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
):
    await _ensure_meeting_access(db, principal, meeting_id)
    from sqlalchemy import select
    from app.db.models.recruitment import CandidateModel, InterviewMeetingModel, JobPostingModel
    from ai.pipelines.interview_questions import generate_interview_questions_ai
    from ai.models.recruitment import QuestionGenerationPayload

    meeting_stmt = select(InterviewMeetingModel).where(InterviewMeetingModel.id == meeting_id)
    meeting = (await db.execute(meeting_stmt)).scalar_one_or_none()
    if meeting is None:
        raise HTTPException(status_code=404, detail="Meeting not found")

    candidate_stmt = select(CandidateModel).where(CandidateModel.id == meeting.candidate_id)
    candidate = (await db.execute(candidate_stmt)).scalar_one_or_none()

    job = await db.get(JobPostingModel, candidate.job_id) if candidate and candidate.job_id else None

    candidate_context = ""
    if candidate is not None:
        skills = ", ".join(candidate.extracted_skills or [])
        candidate_context = (
            f"Candidate summary: {candidate.professional_summary or ''}\n"
            f"Candidate skills: {skills}\n"
            f"Candidate experience: {candidate.experience or ''}\n"
        )

    payload = QuestionGenerationPayload(
        job_title=meeting.job_role,
        jd_text=f"{job.jd_text if job and job.jd_text else ''}\n\n{candidate_context}".strip(),
        round_name="TR Interview",
    )
    await db.commit()
    questions = await asyncio.wait_for(generate_interview_questions_ai(payload), timeout=90)
    return questions


# ─────────────────────────────────────────────
# ROUND SCORES ENDPOINTS
# ─────────────────────────────────────────────
from uuid import uuid4
from datetime import datetime, timezone
from app.db.models.recruitment import RoundScoreModel


class CodingSolution(BaseModel):
    language: Literal["c", "cpp", "java", "python", "javascript", "sql"]
    code: str = Field(max_length=20000)


class RoundScoreSubmitRequest(BaseModel):
    answers: list[int | None] = Field(default_factory=list, max_length=100)
    codingTicket: str | None = Field(default=None, max_length=500000)
    solutions: dict[str, CodingSolution] = Field(default_factory=dict, max_length=8)
    candidateId: str
    jobId: str
    roundName: str
    roundIndex: int
    correctAnswers: int = 0
    totalQuestions: int = 0
    percentage: int = 0


class RoundScoreItem(BaseModel):
    id: str
    candidateId: str
    jobId: str
    roundName: str
    roundIndex: int
    correctAnswers: int
    totalQuestions: int
    percentage: int
    isCompleted: bool
    completedAt: str


class RoundScoreListResponse(BaseModel):
    items: list[RoundScoreItem]


@router.post("/round-scores", response_model=RoundScoreItem)
async def submit_round_score(
    body: RoundScoreSubmitRequest,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session)
) -> RoundScoreItem:
    """Submit a round score for a candidate."""
    from sqlalchemy import select

    await _ensure_candidate_access(db, principal, body.candidateId)
    
    job = await db.get(JobPostingModel, body.jobId)
    if job is None:
        raise HTTPException(404, "Role not found")
    owner = await db.get(CandidateModel, body.candidateId)
    if (principal.role != "candidate" or not owner or owner.job_id != body.jobId
            or owner.status != "selected" or owner.pipeline_stage == "Archived" or not job.is_active):
        raise HTTPException(403, "This round is not available for your application.")
    rounds = job_questions.round_names(job)
    if not 0 <= body.roundIndex < len(rounds) or rounds[body.roundIndex] != body.roundName:
        raise HTTPException(422, "Round does not match this role.")
    attempt = await db.get(WorkItem, attempt_key(owner.id, job.id, body.roundIndex))
    if not attempt or time.time() > attempt.payload["expires"] + 15:
        raise HTTPException(409, "This attempt has expired or was not started.")
    if job_questions.round_key(body.roundName) == "coding":
        if body.codingTicket != attempt.payload["ticket"]:
            raise HTTPException(403, "This assessment belongs to another attempt.")
        await db.commit()  # Return the connection while the sandbox runs.
        passed = total = 0
        for question in job_questions.timed_questions(job, owner.id, body.roundName):
            question_id = question["id"]
            spec = {"cases": question["test_cases"], "type": "coding", "schema": None}
            total += len(spec["cases"])
            solution = body.solutions.get(question_id)
            if solution and solution.code.strip():
                permitted = {"coding": {"c", "cpp", "java", "python", "javascript"}, "frontend": {"javascript"}, "sql": {"sql"}}
                if solution.language not in permitted[spec["type"]]:
                    raise HTTPException(422, "Language does not match the question.")
                result = await evaluate_submission(spec["type"], solution.code, spec["cases"], spec["schema"], solution.language)
                passed += result["passed"]
        body.correctAnswers, body.totalQuestions, body.percentage = passed, total, round(100 * passed / total)

    else:
        items = job_questions.timed_questions(job, body.candidateId, body.roundName)
        if not job.questions_locked or len(body.answers) > len(items):
            raise HTTPException(422, "Open this assessment before submitting answers.")
        correct = sum(answer == q["correct_index"] for answer, q in zip(body.answers, items))
        body.correctAnswers = correct
        body.totalQuestions = len(items)
        body.percentage = round(100 * correct / len(items))

    # Sequential completion checks for different rounds of the same application.
    await db.refresh(owner, with_for_update=True)
    if owner.status != "selected" or owner.job_id != job.id or owner.pipeline_stage == "Archived":
        raise HTTPException(409, "The application changed while grading.")
    now = datetime.now(timezone.utc)
    from sqlalchemy import delete
    claimed = await db.execute(delete(WorkItem).where(WorkItem.key == attempt.key, WorkItem.payload["ticket"].as_string() == attempt.payload["ticket"]))
    if not claimed.rowcount:
        raise HTTPException(409, "The attempt is no longer active.")
    score = RoundScoreModel(id=f"rs-{uuid4().hex[:12]}", candidate_id=owner.id, job_id=job.id,
        round_name=body.roundName, round_index=body.roundIndex, correct_answers=body.correctAnswers,
        total_questions=body.totalQuestions, percentage=body.percentage, is_completed=True,
        completed_at=now, created_at=now)
    db.add(score)
    try:
        await db.flush()
        completed = set(await db.scalars(select(RoundScoreModel.round_index).where(
            RoundScoreModel.candidate_id == owner.id, RoundScoreModel.job_id == job.id,
            RoundScoreModel.is_completed.is_(True))))
        if set(range(len(rounds))).issubset(completed):
            owner.status = "interview_completed"
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "This round has already been submitted.") from exc
    saved = score
    return RoundScoreItem(
        id=saved.id,
        candidateId=saved.candidate_id,
        jobId=saved.job_id,
        roundName=saved.round_name,
        roundIndex=saved.round_index,
        correctAnswers=saved.correct_answers,
        totalQuestions=saved.total_questions,
        percentage=saved.percentage,
        isCompleted=saved.is_completed,
        completedAt=saved.completed_at.isoformat() if saved.completed_at else "",
    )


@router.get("/round-scores/{candidate_id}", response_model=RoundScoreListResponse)
async def get_candidate_round_scores(
    candidate_id: str,
    job_id: str | None = None,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session)
) -> RoundScoreListResponse:
    """Get all round scores for a candidate, optionally filtered by job."""
    from sqlalchemy import select

    await _ensure_candidate_access(db, principal, candidate_id)
    
    stmt = select(RoundScoreModel).where(RoundScoreModel.candidate_id == candidate_id)
    if job_id:
        stmt = stmt.where(RoundScoreModel.job_id == job_id)
    stmt = stmt.order_by(RoundScoreModel.round_index.asc())
    
    result = await db.execute(stmt)
    scores = result.scalars().all()
    
    return RoundScoreListResponse(items=[
        RoundScoreItem(
            id=s.id,
            candidateId=s.candidate_id,
            jobId=s.job_id,
            roundName=s.round_name,
            roundIndex=s.round_index,
            correctAnswers=s.correct_answers,
            totalQuestions=s.total_questions,
            percentage=s.percentage,
            isCompleted=s.is_completed,
            completedAt=s.completed_at.isoformat() if s.completed_at else "",
        )
        for s in scores
    ])


@router.get(
    "/round-scores/job/{job_id}",
    response_model=RoundScoreListResponse,
    dependencies=[Depends(require_hr)],
)
async def get_job_round_scores(
    job_id: str,
    db: AsyncSession = Depends(get_db_session)
) -> RoundScoreListResponse:
    """Get all round scores for a job (for HR dashboard)."""
    from sqlalchemy import select
    
    stmt = select(RoundScoreModel).where(
        RoundScoreModel.job_id == job_id
    ).order_by(RoundScoreModel.candidate_id.asc(), RoundScoreModel.round_index.asc())
    
    result = await db.execute(stmt)
    scores = result.scalars().all()
    
    return RoundScoreListResponse(items=[
        RoundScoreItem(
            id=s.id,
            candidateId=s.candidate_id,
            jobId=s.job_id,
            roundName=s.round_name,
            roundIndex=s.round_index,
            correctAnswers=s.correct_answers,
            totalQuestions=s.total_questions,
            percentage=s.percentage,
            isCompleted=s.is_completed,
            completedAt=s.completed_at.isoformat() if s.completed_at else "",
        )
        for s in scores
    ])


@router.delete("/round-scores/{score_id}", dependencies=[Depends(require_hr)])
async def delete_round_score(
    score_id: str,
    db: AsyncSession = Depends(get_db_session)
):
    """Delete a specific round score."""
    from sqlalchemy import delete
    stmt = delete(RoundScoreModel).where(RoundScoreModel.id == score_id)
    await db.execute(stmt)
    await db.commit()
    return {"status": "success", "message": "Round score deleted"}


@router.delete(
    "/round-scores/candidate/{candidate_id}/job/{job_id}",
    dependencies=[Depends(require_hr)],
)
async def reset_candidate_scores(
    candidate_id: str,
    job_id: str,
    db: AsyncSession = Depends(get_db_session)
):
    """Delete all round scores for a candidate's specific job and reset status if needed."""
    from sqlalchemy import delete, select, update
    from app.db.models.recruitment import CandidateModel
    
    await db.execute(delete(WorkItem).where(WorkItem.kind=="attempt",
        WorkItem.key.startswith(f"attempt:{candidate_id}:{job_id}:", autoescape=True)))
    # Delete all scores for this candidate and job
    stmt = delete(RoundScoreModel).where(
        RoundScoreModel.candidate_id == candidate_id,
        RoundScoreModel.job_id == job_id
    )
    await db.execute(stmt)
    
    # Reset candidate status back to 'selected' (Scheduled) if they were 'interview_completed'
    candidate_stmt = select(CandidateModel).where(CandidateModel.id == candidate_id)
    res = await db.execute(candidate_stmt)
    candidate = res.scalar_one_or_none()
    
    if candidate and candidate.status == "interview_completed":
        candidate.status = "selected"
        # Also clear any cached results in the candidate model if they exist
        # Assuming results might be stored in a JSON field if they are not just in RoundScoreModel
    
    await db.commit()
    return {"status": "success", "message": "Candidate scores reset and status updated"}
