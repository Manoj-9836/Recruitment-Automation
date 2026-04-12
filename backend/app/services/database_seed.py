from __future__ import annotations

from sqlalchemy import delete, select, text

from app.db.base import Base
from app.db.models.recruitment import CandidateModel, JobPostingModel, UserModel
from app.db.session import AsyncSessionLocal, engine
from app.utils.security import hash_password


SEED_CANDIDATES = []

SEED_JOBS: list[dict] = []


async def init_database() -> None:
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)

        # Helper to safely add columns for SQLite (which doesn't support 'ADD COLUMN IF NOT EXISTS')
        async def safe_add_column(table: str, col: str, definition: str):
            try:
                await connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {definition}"))
            except Exception:
                pass # Column likely already exists

        # Ensure backward compatibility for previously created tables.
        await safe_add_column("users", "password_hash", "VARCHAR(255) NOT NULL DEFAULT ''")
        await safe_add_column("users", "role", "VARCHAR(50) NOT NULL DEFAULT 'hr'")

        await safe_add_column("jobs", "jd_file_url", "TEXT")
        await safe_add_column("jobs", "jd_text", "TEXT")
        await safe_add_column("jobs", "apply_slug", "VARCHAR(255)")
        await safe_add_column("jobs", "is_active", "BOOLEAN NOT NULL DEFAULT true")
        await safe_add_column("jobs", "interview_rounds", "JSON")
        await safe_add_column("jobs", "department", "VARCHAR(128)")
        await safe_add_column("jobs", "location", "VARCHAR(255)")
        await safe_add_column("jobs", "work_type", "VARCHAR(64)")
        await safe_add_column("jobs", "experience_min", "INTEGER")
        await safe_add_column("jobs", "experience_max", "INTEGER")
        await safe_add_column("jobs", "salary_currency", "VARCHAR(16)")
        await safe_add_column("jobs", "salary_min", "INTEGER")
        await safe_add_column("jobs", "salary_max", "INTEGER")
        await safe_add_column("jobs", "application_deadline", "VARCHAR(32)")

        await safe_add_column("candidates", "linkedin_url", "TEXT")
        await safe_add_column("candidates", "github_url", "TEXT")
        await safe_add_column("candidates", "portfolio_url", "TEXT")
        await safe_add_column("candidates", "current_company", "VARCHAR(255)")
        await safe_add_column("candidates", "profile_photo_url", "TEXT")
        await safe_add_column("candidates", "resume_file_url", "TEXT")
        await safe_add_column("candidates", "authorization_status", "VARCHAR(50) NOT NULL DEFAULT 'pending'")
        await safe_add_column("candidates", "password_hash", "VARCHAR(255)")

        await safe_add_column("interview_meetings", "interview_type", "VARCHAR(32) NOT NULL DEFAULT 'hr'")
        await safe_add_column("interview_meetings", "meeting_status", "VARCHAR(32) NOT NULL DEFAULT 'scheduled'")
        await safe_add_column("interview_meetings", "fullscreen_warnings", "INTEGER NOT NULL DEFAULT 0")
        await safe_add_column("interview_meetings", "confidence_score", "FLOAT")
        await safe_add_column("interview_meetings", "eye_contact_score", "FLOAT")
        await safe_add_column("interview_meetings", "final_score", "FLOAT")
        await safe_add_column("interview_meetings", "analytics_payload", "JSON")

    async with AsyncSessionLocal() as session:
        # Remove legacy seeded jobs from previous schema versions.
        await session.execute(delete(JobPostingModel).where(JobPostingModel.apply_slug.is_(None)))

        # Seed HR user
        existing_hr = await session.scalar(select(UserModel).where(UserModel.email == "hr@company.com"))
        if existing_hr is None:
            session.add(
                UserModel(
                    email="hr@company.com",
                    password_hash=hash_password("hr123"),
                    role="hr",
                )
            )
        else:
            existing_hr.password_hash = hash_password("hr123")
            existing_hr.role = "hr"

        # Seed jobs
        existing_jobs = await session.scalar(select(JobPostingModel.id).limit(1))
        if existing_jobs is None and SEED_JOBS:
            session.add_all(JobPostingModel(**payload) for payload in SEED_JOBS)

        # Seed candidates
        existing_candidates = await session.scalar(select(CandidateModel.id))
        if existing_candidates is None:
            session.add_all(CandidateModel(**payload) for payload in SEED_CANDIDATES)

        # Removed: Candidate users are no longer auto-seeded
        # Only HR user (hr@company.com) is seeded above

        await session.commit()
