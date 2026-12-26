from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import BigInteger, JSON, Boolean, false, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UserModel(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(50), nullable=False)


class CandidateModel(Base):
    __tablename__ = "candidates"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1", nullable=False)
    candidate_name: Mapped[str] = mapped_column(String(255), nullable=False)
    job_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    pipeline_stage: Mapped[str | None] = mapped_column(String(16), nullable=True)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    stage_entered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    gender: Mapped[str | None] = mapped_column(String(16), nullable=True)
    date_of_birth: Mapped[str | None] = mapped_column(String(10), nullable=True)
    job_role: Mapped[str] = mapped_column(String(255), nullable=False)
    ats_score: Mapped[int] = mapped_column(Integer, nullable=False)
    extracted_skills: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    certifications: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    achievements: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    experience: Mapped[str] = mapped_column(Text, nullable=False)
    suitability: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(64), nullable=True)
    location: Mapped[str | None] = mapped_column(String(255), nullable=True)
    education: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    languages: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    professional_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    projects: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    zoom_link: Mapped[str | None] = mapped_column(Text, nullable=True)
    linkedin_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    github_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    portfolio_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    current_company: Mapped[str | None] = mapped_column(String(255), nullable=True)
    profile_photo_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    resume_file_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    authorization_status: Mapped[str] = mapped_column(String(50), nullable=False, default="pending")
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)


class ApplicationDecisionNoticeModel(Base):
    """Keep the minimum delivery data across permanent application deletion."""

    __tablename__ = "application_decision_notices"

    candidate_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    previous_stage: Mapped[str | None] = mapped_column(String(16))
    recipient: Mapped[str | None] = mapped_column(String(255))
    name: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str | None] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    due_at: Mapped[int | None] = mapped_column(Integer, index=True)


class CandidateSetupModel(Base):
    __tablename__ = "candidate_setup_links"
    email: Mapped[str] = mapped_column(String(255), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires: Mapped[int] = mapped_column(Integer)


class ConnectedAccount(Base):
    __tablename__ = "connected_accounts"
    owner: Mapped[str] = mapped_column(String(280), primary_key=True)
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    account_email: Mapped[str] = mapped_column(String(255))
    refresh_token: Mapped[str] = mapped_column(Text)
    access_token: Mapped[str] = mapped_column(Text)
    expires: Mapped[int] = mapped_column(Integer)


class ConnectionRequest(Base):
    __tablename__ = "connection_requests"
    state_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    browser_hash: Mapped[str] = mapped_column(String(64))
    owner: Mapped[str] = mapped_column(String(280))
    provider: Mapped[str] = mapped_column(String(16))
    expires: Mapped[int] = mapped_column(Integer)


class IntegrationTokenModel(Base):
    """Stored OAuth tokens for Zoom and Google Calendar (server-side automation)."""

    __tablename__ = "integration_tokens"

    provider: Mapped[str] = mapped_column(String(32), primary_key=True)
    refresh_token: Mapped[str] = mapped_column(Text, nullable=False)
    access_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    access_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    account_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        onupdate=_utcnow,
    )


class RecruiterDecisionModel(Base):
    __tablename__ = "recruiter_decisions"
    candidate_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    author: Mapped[str] = mapped_column(String(255), primary_key=True)
    content: Mapped[dict] = mapped_column(JSON, nullable=False)


class RecruiterQuestionSetModel(Base):
    __tablename__ = "recruiter_question_sets"

    candidate_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    stage: Mapped[str] = mapped_column(String(2), primary_key=True)
    source_hash: Mapped[str] = mapped_column(String(64))
    questions: Mapped[list[dict]] = mapped_column(JSON)
    fallback_reason: Mapped[str | None] = mapped_column(String(24))


class InterviewLoopModel(Base):
    __tablename__ = "interview_loops"
    candidate_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    day: Mapped[str] = mapped_column(String(10))
    sessions: Mapped[list] = mapped_column(JSON)
    booked: Mapped[bool] = mapped_column(Boolean)
    version: Mapped[int] = mapped_column(Integer)


class InterviewReservationModel(Base):
    __tablename__ = "interview_reservations"
    day: Mapped[str] = mapped_column(String(10), primary_key=True)
    interviewer: Mapped[int] = mapped_column(Integer, primary_key=True)
    quarter: Mapped[int] = mapped_column(Integer, primary_key=True)
    candidate_id: Mapped[str] = mapped_column(String(64), index=True)


class InterviewMeetingModel(Base):
    __tablename__ = "interview_meetings"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    candidate_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    candidate_name: Mapped[str] = mapped_column(String(255), nullable=False)
    job_role: Mapped[str] = mapped_column(String(255), nullable=False)
    candidate_email: Mapped[str] = mapped_column(String(255), nullable=False)
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="UTC")
    interview_type: Mapped[str] = mapped_column(String(32), nullable=False, default="hr")
    meeting_status: Mapped[str] = mapped_column(String(32), nullable=False, default="scheduled")
    zoom_meeting_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    zoom_join_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    google_event_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    fullscreen_warnings: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    confidence_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    eye_contact_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    final_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    analytics_payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        onupdate=_utcnow,
    )


class JobPostingModel(Base):
    __tablename__ = "jobs"
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=_utcnow)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    department: Mapped[str | None] = mapped_column(String(128), nullable=True)
    location: Mapped[str | None] = mapped_column(String(255), nullable=True)
    work_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    experience_min: Mapped[int | None] = mapped_column(Integer, nullable=True)
    experience_max: Mapped[int | None] = mapped_column(Integer, nullable=True)
    salary_currency: Mapped[str | None] = mapped_column(String(16), nullable=True)
    salary_min: Mapped[int | None] = mapped_column(Integer, nullable=True)
    salary_max: Mapped[int | None] = mapped_column(Integer, nullable=True)
    application_deadline: Mapped[str | None] = mapped_column(String(32), nullable=True)
    required_ats: Mapped[int] = mapped_column(Integer, nullable=False)
    jd_file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    jd_file_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    jd_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    apply_slug: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    interview_rounds: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True, default=list)
    assessment_plan: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=lambda: ["aptitude", "verbal", "coding"]
    )
    question_bank: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    questions_locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    coding_questions: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)


class RecruiterAssignmentModel(Base):
    __tablename__ = "recruiter_assignments"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), primary_key=True)
    type: Mapped[str] = mapped_column(String(2), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))


class RecruiterInviteModel(Base):
    __tablename__ = "recruiter_invites"
    email: Mapped[str] = mapped_column(String(254), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires: Mapped[int] = mapped_column(Integer)


class RecruiterNoticeModel(Base):
    __tablename__ = "recruiter_notices"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), primary_key=True)
    signature: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16))


class RecruiterAvailabilityModel(Base):
    __tablename__ = "recruiter_availability"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    day: Mapped[str | None] = mapped_column(String(10), nullable=True)
    weekday: Mapped[int | None] = mapped_column(Integer, nullable=True)
    start_minute: Mapped[int] = mapped_column(Integer, nullable=False)
    end_minute: Mapped[int] = mapped_column(Integer, nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )


class RecruiterAvailabilityCheckModel(Base):
    __tablename__ = "recruiter_availability_checks"

    email: Mapped[str] = mapped_column(String(254), primary_key=True)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class RecruiterAvailabilityNotificationModel(Base):
    __tablename__ = "recruiter_availability_notifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RoundScoreModel(Base):
    """Stores individual round scores for candidates."""

    __tablename__ = "round_scores"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    candidate_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    job_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    round_name: Mapped[str] = mapped_column(String(255), nullable=False)
    round_index: Mapped[int] = mapped_column(Integer, nullable=False)
    correct_answers: Mapped[int] = mapped_column(Integer, nullable=False)
    total_questions: Mapped[int] = mapped_column(Integer, nullable=False)
    percentage: Mapped[int] = mapped_column(Integer, nullable=False)
    is_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    completed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class CandidateScreeningAssessmentModel(Base):
    __tablename__ = "candidate_screening_assessments"

    candidate_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ready")
    generation_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="idle", server_default="idle"
    )
    generation_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    evaluation_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    questions: Mapped[list[dict]] = mapped_column(JSON, nullable=False)
    answers: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    scorecard: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ai_analysis: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    proctor_signals: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WorkItem(Base):
    """Durable state shared by web processes, workers and provider recovery."""
    __tablename__ = "work_items"
    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), index=True)
    payload: Mapped[dict] = mapped_column(JSON)
    due: Mapped[int | None] = mapped_column(Integer, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=True)


from sqlalchemy import Index, func

Index("ix_candidate_email_lower", func.lower(CandidateModel.email))
Index("ix_candidate_job_stage", CandidateModel.job_id, CandidateModel.pipeline_stage, CandidateModel.id)
Index("ix_assignment_email_job", RecruiterAssignmentModel.email, RecruiterAssignmentModel.job_id)
Index("uq_round_submission", RoundScoreModel.candidate_id, RoundScoreModel.job_id, RoundScoreModel.round_index, unique=True)


class CandidateChange(Base):
    """Only keys are journaled. A reader always reloads current authorized data."""
    __tablename__ = "candidate_changes"
    __table_args__ = {"sqlite_autoincrement": True}
    seq: Mapped[int] = mapped_column(BigInteger().with_variant(Integer(), "sqlite"), primary_key=True)
    tx: Mapped[int] = mapped_column(BigInteger, default=0)
    candidate_id: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


Index("ix_recent_jobs", JobPostingModel.created_at, JobPostingModel.id)
Index("ix_recent_people", CandidateModel.applied_at, CandidateModel.id)
Index("ix_top_people", CandidateModel.ats_score, CandidateModel.id)
Index("ix_recent_meetings", InterviewMeetingModel.created_at, InterviewMeetingModel.id)
Index("ix_change_expiry", CandidateChange.created_at, CandidateChange.seq)
Index("ix_change_tx", CandidateChange.tx, CandidateChange.seq)
Index("ix_user_lower", func.lower(UserModel.email))
Index("ix_candidate_stage", CandidateModel.pipeline_stage, CandidateModel.id)
Index("ix_job_applied", CandidateModel.job_id, CandidateModel.applied_at, CandidateModel.id)
Index("ix_meeting_history", InterviewMeetingModel.candidate_id, InterviewMeetingModel.start_at)
Index("ix_meeting_start", InterviewMeetingModel.start_at, InterviewMeetingModel.id)
Index("ix_loop_day", InterviewLoopModel.day, InterviewLoopModel.candidate_id)
Index("ix_assessment_job", CandidateScreeningAssessmentModel.job_id, CandidateScreeningAssessmentModel.candidate_id)
Index("ix_assessment_status", CandidateScreeningAssessmentModel.status, CandidateScreeningAssessmentModel.candidate_id)
Index("ix_work_kind_due", WorkItem.kind, WorkItem.due, WorkItem.key)
Index("ix_work_dispatch", WorkItem.due, WorkItem.key)
Index("ix_work_expiry", WorkItem.kind, WorkItem.created_at)
Index("ix_notice_read", RecruiterAvailabilityNotificationModel.read_at, RecruiterAvailabilityNotificationModel.occurred_at)
Index("ix_job_scores", RoundScoreModel.job_id, RoundScoreModel.candidate_id, RoundScoreModel.round_index)
