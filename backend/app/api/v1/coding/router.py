from typing import Literal

import time
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from app.db.session import get_db_session
from app.db.models.recruitment import CandidateModel, CandidateScreeningAssessmentModel, JobPostingModel, WorkItem
from app.services import job_questions
from pydantic import BaseModel, Field
from app.api.dependencies import require_authenticated
from .executor import evaluate_submission


class RunCase(BaseModel):
    input: str = Field(max_length=8000)
    output: str | None = Field(default=None, max_length=8000)


class EvaluationRequest(BaseModel):
    type: Literal["coding", "sql", "frontend"]
    language: Literal["c", "cpp", "java", "python", "javascript", "sql"] | None = None
    code: str = Field(min_length=1, max_length=20000)
    test_cases: list[RunCase] = Field(min_length=1, max_length=12)
    schema_sql: str | None = Field(default=None, max_length=12000)


router = APIRouter(prefix="/coding", tags=["coding"])


@router.get("/health")
async def coding_health() -> dict[str, str]:
    return {"module": "coding", "status": "ok"}


async def active_coding_test(db, principal):
    C, J, A = CandidateModel, JobPostingModel, CandidateScreeningAssessmentModel
    rows = await db.execute(select(C.id, J.id, J.interview_rounds, A.questions)
        .select_from(C).join(J, J.id == C.job_id).outerjoin(A, (A.candidate_id == C.id) & (A.job_id == J.id) & (A.status == "ready"))
        .where(C.email == principal.email, J.is_active.is_(True), C.status == "selected",
               C.pipeline_stage != "Archived", C.authorization_status.in_(["authorized", "credentials_sent", "portal_accessed"])))
    keys = []
    for candidate_id, job_id, rounds, questions in rows:
        if any(section["type"] == "coding" for section in questions or []):
            return True
        for index, entry in enumerate(rounds or job_questions.LEGACY_ROUNDS):
            if job_questions.round_key(entry if isinstance(entry, str) else entry["name"]) == "coding":
                keys.append(f"attempt:{candidate_id}:{job_id}:{index}")
    if not keys:
        return False
    attempts = await db.scalars(select(WorkItem.payload).where(WorkItem.key.in_(keys), WorkItem.kind == "attempt"))
    return any(payload["expires"] > time.time() for payload in attempts)


@router.post("/evaluate")
async def evaluate_code_api(body: EvaluationRequest, principal=Depends(require_authenticated),
                            db=Depends(get_db_session)):
    if principal.role != "hr" and not await active_coding_test(db, principal):
        raise HTTPException(403, "Start your assigned coding test before running code.")
    await db.rollback()  # Release the read transaction before starting the sandbox.
    return await evaluate_submission(**body.model_dump())
