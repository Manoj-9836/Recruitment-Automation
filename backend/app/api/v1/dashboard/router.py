from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_hr
from app.core import coordination
from app.db.models.recruitment import CandidateModel, InterviewMeetingModel, JobPostingModel
from app.db.session import get_db_session, reporting_engine, engine, reporting_session

report_db = reporting_session if reporting_engine is not engine else get_db_session
from app.schemas.dashboard import (
    DashboardActivity,
    DashboardCandidate,
    DashboardInterview,
    DashboardJob,
    DashboardMetric,
    DashboardPipelineStage,
    DashboardResponse,
)

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


def _iso(value: datetime | None) -> str:
    if value is None:
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return value.isoformat().replace("+00:00", "Z")


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


@router.get("/operations", dependencies=[Depends(require_hr)])
async def health_metrics(db=Depends(get_db_session)):
    from app.services.maintenance import stats, submission_metrics
    return {"queue": await stats(db), "pool": engine.pool.status(), "applications": submission_metrics()}


@router.get("", response_model=DashboardResponse, dependencies=[Depends(require_hr)])
async def get_dashboard(db: AsyncSession = Depends(report_db)) -> DashboardResponse:
    name = coordination.key("dashboard:v1")
    cache = coordination.client
    if cache:
        try:
            cached = await cache.get(name)
            if cached:
                return DashboardResponse.model_validate_json(cached)
        except (coordination.RedisError, ValueError):
            pass
    C, J, M = CandidateModel, JobPostingModel, InterviewMeetingModel
    now = datetime.now(timezone.utc)
    statuses = dict((await db.execute(select(C.status, func.count()).group_by(C.status))).all())
    active_jobs = await db.scalar(select(func.count()).select_from(J).where(J.is_active.is_(True)))
    active = M.meeting_status.in_(("scheduled", "live"))
    scheduled = await db.scalar(select(func.count()).select_from(M).where(active))
    completed = statuses.get("interview_completed", 0)
    jobs = await db.execute(
        select(J.id, J.title, J.is_active, J.created_at,
               select(func.count()).select_from(C).where(C.job_id == J.id).scalar_subquery().label("applicants"))
        .order_by(J.created_at.desc().nulls_last(), J.id.desc()).limit(5))
    people = select(C.id, C.candidate_name, C.job_role, C.ats_score, C.applied_at)
    top = await db.execute(people.order_by(C.ats_score.desc(), C.id.desc()).limit(5))
    recent = await db.execute(people.where(C.applied_at.is_not(None))
                              .order_by(C.applied_at.desc(), C.id.desc()).limit(5))
    events = select(M.id, M.candidate_name, M.job_role, M.start_at, M.created_at, M.interview_type)
    meetings = await db.execute(events.order_by(M.created_at.desc(), M.id.desc()).limit(5))
    upcoming = await db.execute(events.where(active, M.start_at >= now).order_by(M.start_at, M.id).limit(5))
    recent_activity: list[DashboardActivity] = []
    for meeting in meetings:
        recent_activity.append(DashboardActivity(
            id=f"meeting-{meeting.id}",
            kind="interview",
            title="Interview scheduled",
            detail=f"{meeting.candidate_name} - {meeting.job_role}",
            occurredAt=_iso(_as_utc(meeting.created_at)),
        ))
    for candidate in recent:
        recent_activity.append(DashboardActivity(
            id=f"candidate-{candidate.id}",
            kind="candidate",
            title="New application received",
            detail=f"{candidate.candidate_name} applied for {candidate.job_role}",
            occurredAt=_iso(_as_utc(candidate.applied_at)),
        ))

    result = DashboardResponse(
        metrics={
            "activeJobs": DashboardMetric(value=active_jobs, change=0),
            "totalApplicants": DashboardMetric(value=sum(statuses.values()), change=0),
            "interviewsScheduled": DashboardMetric(value=scheduled, change=0),
            "offersMade": DashboardMetric(value=completed, change=0),
        },
        pipeline=[
            DashboardPipelineStage(label="Applied", value=sum(statuses.values())),
            DashboardPipelineStage(label="Screening", value=statuses.get("pending", 0)),
            DashboardPipelineStage(label="Assessment", value=statuses.get("selected", 0)),
            DashboardPipelineStage(label="Interview", value=scheduled),
            DashboardPipelineStage(label="Offer", value=completed),
        ],
        recentActivity=sorted(recent_activity, key=lambda item: item.occurredAt, reverse=True)[:5],
        recentJobs=[
            DashboardJob(
                id=job.id,
                title=job.title,
                applicants=job.applicants,
                status="Active" if job.is_active else "Closed",
                createdOn=_iso(_as_utc(job.created_at)) if job.created_at else None,
            )
            for job in jobs
        ],
        topCandidates=[
            DashboardCandidate(id=candidate.id, name=candidate.candidate_name, role=candidate.job_role, score=candidate.ats_score)
            for candidate in top
        ],
        upcomingInterviews=[
            DashboardInterview(
                id=meeting.id,
                candidateName=meeting.candidate_name,
                role=meeting.job_role,
                startAt=_iso(meeting.start_at),
                interviewType=meeting.interview_type,
            )
            for meeting in upcoming
        ],
    )
    if cache:
        await db.commit()
        try:
            await cache.set(name, result.model_dump_json(), ex=15)
        except coordination.RedisError:
            pass
    return result
