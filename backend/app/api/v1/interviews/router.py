from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, status
import logging
from collections import defaultdict
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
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
    schedule_shortlisted_candidates,
    schedule_interview_for_candidate,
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
            await ws.send_json(payload)
        except Exception:
            stale.append((ws, _role))

    if stale:
        room = _signal_rooms.get(meeting_id, [])
        _signal_rooms[meeting_id] = [item for item in room if item not in stale]

    if not _signal_rooms.get(meeting_id):
        _signal_rooms.pop(meeting_id, None)


@router.websocket("/ws/{meeting_id}/{participant}")
async def interview_signal_ws(websocket: WebSocket, meeting_id: str, participant: str) -> None:
    role = (participant or "candidate").strip().lower()
    if role not in {"candidate", "hr"}:
        role = "candidate"

    await websocket.accept()
    room = _signal_rooms[meeting_id]
    room.append((websocket, role))

    existing_roles = [r for ws, r in room if ws is not websocket]
    await websocket.send_json({"type": "participants", "roles": existing_roles})
    await _broadcast_room(
        meeting_id,
        {"type": "participant-joined", "role": role},
        exclude=websocket,
    )

    try:
        while True:
            data = await websocket.receive_json()
            await _broadcast_room(
                meeting_id,
                {"type": "signal", "from": role, "payload": data},
                exclude=websocket,
            )
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Interview signaling socket error for meeting=%s role=%s", meeting_id, role)
    finally:
        room = _signal_rooms.get(meeting_id, [])
        _signal_rooms[meeting_id] = [item for item in room if item[0] is not websocket]
        if not _signal_rooms[meeting_id]:
            _signal_rooms.pop(meeting_id, None)
            return
        await _broadcast_room(meeting_id, {"type": "participant-left", "role": role})


@router.get("/health")
async def interviews_health() -> dict[str, str]:
    return {"module": "interviews", "status": "ok"}


@router.get("", response_model=InterviewListResponse)
async def get_interviews(db: AsyncSession = Depends(get_db_session)) -> InterviewListResponse:
    items = await list_meetings(db)
    return InterviewListResponse(items=[InterviewMeetingItem(**i) for i in items])


@router.post("/schedule", response_model=InterviewMeetingItem)
async def schedule_interview(
    body: ScheduleInterviewRequest,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    if body.workEndHour <= body.workStartHour:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="workEndHour must be greater than workStartHour.",
        )
    try:
        row = await schedule_interview_for_candidate(
            db,
            candidate_id=body.candidateId,
            duration_minutes=body.durationMinutes,
            tz_name=body.timezone,
            work_start_hour=body.workStartHour,
            work_end_hour=body.workEndHour,
            interview_type=body.interviewType,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return InterviewMeetingItem(**interview_meeting_to_dict(row))


@router.get("/candidate/{candidate_id}", response_model=InterviewListResponse)
async def get_interviews_for_candidate(
    candidate_id: str,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewListResponse:
    items = await list_meetings_for_candidate(db, candidate_id=candidate_id)
    return InterviewListResponse(items=[InterviewMeetingItem(**i) for i in items])


@router.get("/shortlisted-summary", response_model=ShortlistSummaryResponse)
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


@router.post("/schedule-shortlisted", response_model=ScheduleShortlistedResponse)
async def schedule_shortlisted_tr_interviews(
    body: ScheduleShortlistedRequest,
    db: AsyncSession = Depends(get_db_session),
) -> ScheduleShortlistedResponse:
    if body.workEndHour <= body.workStartHour:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="workEndHour must be greater than workStartHour.",
        )

    try:
        scheduled, failed = await schedule_shortlisted_candidates(
            db,
            threshold=body.threshold,
            duration_minutes=body.durationMinutes,
            tz_name=body.timezone,
            work_start_hour=body.workStartHour,
            work_end_hour=body.workEndHour,
            break_minutes=body.breakMinutes,
            interview_type=body.interviewType,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return ScheduleShortlistedResponse(
        scheduledCount=len(scheduled),
        failedCount=len(failed),
        meetings=[InterviewMeetingItem(**interview_meeting_to_dict(row)) for row in scheduled],
        failed=failed,
    )


@router.delete("/{meeting_id}", response_model=MeetingDeleteResponse)
async def delete_interview(
    meeting_id: str,
    db: AsyncSession = Depends(get_db_session),
) -> MeetingDeleteResponse:
    try:
        await delete_interview_meeting(db, meeting_id=meeting_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return MeetingDeleteResponse()


@router.patch("/{meeting_id}", response_model=InterviewMeetingItem)
async def patch_interview(
    meeting_id: str,
    body: UpdateInterviewRequest,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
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
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    try:
        row = await mark_meeting_status(db, meeting_id=meeting_id, status_value="live")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return InterviewMeetingItem(**interview_meeting_to_dict(row))


@router.post("/{meeting_id}/complete", response_model=InterviewMeetingItem)
async def complete_meeting(
    meeting_id: str,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    try:
        row = await mark_meeting_status(db, meeting_id=meeting_id, status_value="completed")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return InterviewMeetingItem(**interview_meeting_to_dict(row))


@router.post("/{meeting_id}/warnings", response_model=MeetingWarningResponse)
async def report_warning(
    meeting_id: str,
    body: MeetingWarningRequest,
    db: AsyncSession = Depends(get_db_session),
) -> MeetingWarningResponse:
    _ = body
    try:
        row = await increment_fullscreen_warning(db, meeting_id=meeting_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return MeetingWarningResponse(meetingId=row.id, fullscreenWarnings=row.fullscreen_warnings)


@router.post("/{meeting_id}/analytics", response_model=InterviewMeetingItem)
async def update_meeting_analytics(
    meeting_id: str,
    body: MeetingAnalyticsRequest,
    db: AsyncSession = Depends(get_db_session),
) -> InterviewMeetingItem:
    try:
        row = await save_meeting_analytics(
            db,
            meeting_id=meeting_id,
            source=body.source,
            confidence_score=body.confidenceScore,
            eye_contact_score=body.eyeContactScore,
            final_score=body.finalScore,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return InterviewMeetingItem(**interview_meeting_to_dict(row))


from pydantic import BaseModel
class GenerateQuestionsRequest(BaseModel):
    jobId: str
    roundName: str


@router.post("/generate-questions")
async def generate_questions_api(
    body: GenerateQuestionsRequest,
    db: AsyncSession = Depends(get_db_session)
):
    from sqlalchemy import select
    from app.db.models.recruitment import JobPostingModel
    from ai.pipelines.interview_questions import generate_interview_questions_ai
    from ai.pipelines.coding_questions import generate_coding_questions_ai
    from ai.models.recruitment import QuestionGenerationPayload
    
    stmt = select(JobPostingModel).where(JobPostingModel.id == body.jobId)
    res = await db.execute(stmt)
    job = res.scalar_one_or_none()
    if not job:
        logger.warning("generate_questions: job not found, jobId=%s, caller=%s", body.jobId, getattr(body, 'roundName', None))
        raise HTTPException(status_code=404, detail="Job not found")
        
    payload = QuestionGenerationPayload(
        job_title=job.title,
        jd_text=job.jd_text,
        round_name=body.roundName
    )
    
    if "coding" in body.roundName.lower():
        questions = await generate_coding_questions_ai(payload)
    else:
        questions = await generate_interview_questions_ai(payload)
        
    return questions


@router.get("/{meeting_id}/resume-questions")
async def generate_resume_questions_for_meeting(
    meeting_id: str,
    db: AsyncSession = Depends(get_db_session),
):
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

    job_stmt = select(JobPostingModel).where(JobPostingModel.title.ilike(meeting.job_role))
    job = (await db.execute(job_stmt)).scalar_one_or_none()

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
    questions = await generate_interview_questions_ai(payload)
    return questions


# ─────────────────────────────────────────────
# ROUND SCORES ENDPOINTS
# ─────────────────────────────────────────────
from uuid import uuid4
from datetime import datetime, timezone
from app.db.models.recruitment import RoundScoreModel


class RoundScoreSubmitRequest(BaseModel):
    candidateId: str
    jobId: str
    roundName: str
    roundIndex: int
    correctAnswers: int
    totalQuestions: int
    percentage: int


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
    db: AsyncSession = Depends(get_db_session)
) -> RoundScoreItem:
    """Submit a round score for a candidate."""
    from sqlalchemy import select
    
    # Check if score already exists for this round
    stmt = select(RoundScoreModel).where(
        RoundScoreModel.candidate_id == body.candidateId,
        RoundScoreModel.job_id == body.jobId,
        RoundScoreModel.round_index == body.roundIndex
    )
    result = await db.execute(stmt)
    existing = result.scalar_one_or_none()
    
    now = datetime.now(timezone.utc)
    
    if existing:
        # Update existing score
        existing.correct_answers = body.correctAnswers
        existing.total_questions = body.totalQuestions
        existing.percentage = body.percentage
        existing.is_completed = True
        existing.completed_at = now
    else:
        # Create new score entry
        score = RoundScoreModel(
            id=f"rs-{uuid4().hex[:12]}",
            candidate_id=body.candidateId,
            job_id=body.jobId,
            round_name=body.roundName,
            round_index=body.roundIndex,
            correct_answers=body.correctAnswers,
            total_questions=body.totalQuestions,
            percentage=body.percentage,
            is_completed=True,
            completed_at=now,
            created_at=now,
        )
        db.add(score)
    
    await db.commit()
    
    # Fetch the saved record
    stmt = select(RoundScoreModel).where(
        RoundScoreModel.candidate_id == body.candidateId,
        RoundScoreModel.job_id == body.jobId,
        RoundScoreModel.round_index == body.roundIndex
    )
    result = await db.execute(stmt)
    saved = result.scalar_one()
    # After saving the score, check if candidate has now completed all required rounds
    # and if the average percentage meets the threshold for automatic TR scheduling.
    try:
        from sqlalchemy import select
        from app.db.models.recruitment import JobPostingModel, CandidateModel, InterviewMeetingModel

        # Fetch job to determine number of rounds
        job_stmt = select(JobPostingModel).where(JobPostingModel.id == saved.job_id)
        job_res = await db.execute(job_stmt)
        job = job_res.scalar_one_or_none()
        required_rounds = None
        if job and job.interview_rounds:
            # interview_rounds may be a list of strings or objects
            try:
                required_rounds = len(job.interview_rounds)
            except Exception:
                required_rounds = None

        # If job doesn't specify rounds, do not auto-schedule
        if required_rounds and required_rounds > 0:
            # Fetch all completed round scores for this candidate & job
            scores_stmt = select(RoundScoreModel).where(
                RoundScoreModel.candidate_id == saved.candidate_id,
                RoundScoreModel.job_id == saved.job_id,
            )
            scores_res = await db.execute(scores_stmt)
            all_scores = scores_res.scalars().all()
            completed_count = len([s for s in all_scores if s.is_completed])

            # Only proceed when candidate has scores for all rounds
            if completed_count >= required_rounds:
                # compute average percentage
                try:
                    avg_percentage = int(sum(s.percentage for s in all_scores) / len(all_scores))
                except Exception:
                    avg_percentage = 0

                if avg_percentage > 50:
                    # Ensure we don't double-schedule: check existing TR meeting only
                    candidate_stmt = select(CandidateModel).where(CandidateModel.id == saved.candidate_id)
                    cand_res = await db.execute(candidate_stmt)
                    candidate = cand_res.scalar_one_or_none()

                    meet_stmt = select(InterviewMeetingModel).where(
                        InterviewMeetingModel.candidate_id == saved.candidate_id,
                        InterviewMeetingModel.interview_type == "tr",
                        InterviewMeetingModel.meeting_status != "cancelled",
                    )
                    meet_res = await db.execute(meet_stmt)
                    has_tr_meeting = meet_res.scalar_one_or_none() is not None

                    if not has_tr_meeting:
                        # Use reasonable defaults for scheduling; these can be tuned later.
                        # This is the TR interview that follows a passing technical round.
                        try:
                            await schedule_interview_for_candidate(
                                db,
                                candidate_id=saved.candidate_id,
                                duration_minutes=30,
                                tz_name="UTC",
                                work_start_hour=9,
                                work_end_hour=17,
                                interview_type="tr",
                            )
                        except Exception as exc:
                            logger.exception("Auto-scheduling TR interview failed for candidate=%s job=%s: %s", saved.candidate_id, saved.job_id, exc)
    except Exception:
        logger.exception("Error while evaluating auto-schedule conditions for round score %s", saved.id)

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
    db: AsyncSession = Depends(get_db_session)
) -> RoundScoreListResponse:
    """Get all round scores for a candidate, optionally filtered by job."""
    from sqlalchemy import select
    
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


@router.get("/round-scores/job/{job_id}", response_model=RoundScoreListResponse)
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


@router.delete("/round-scores/{score_id}")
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


@router.delete("/round-scores/candidate/{candidate_id}/job/{job_id}")
async def reset_candidate_scores(
    candidate_id: str,
    job_id: str,
    db: AsyncSession = Depends(get_db_session)
):
    """Delete all round scores for a candidate's specific job and reset status if needed."""
    from sqlalchemy import delete, select, update
    from app.db.models.recruitment import CandidateModel
    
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

