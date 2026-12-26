"""Job-scoped questions. Only admin writes call the generators."""
from __future__ import annotations

import random
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.recruitment import CandidateScreeningAssessmentModel, JobPostingModel, RoundScoreModel

DEFAULT_PLAN = ["aptitude", "verbal", "coding"]
ROUND_NAMES = {"aptitude": "Aptitude Round", "verbal": "Verbal Round", "coding": "Coding Round"}
# Existing jobs with no explicit rounds previously used this order in App.tsx.
LEGACY_ROUNDS = ["Aptitude Round", "Reasoning / Mental Ability", "Technical Round (MCQ)", "Coding Round", "Verbal Round"]


def planned_rounds(plan):
    return [{"name": ROUND_NAMES[kind]} for kind in plan]


def round_names(job):
    return [r if isinstance(r, str) else r["name"] for r in job.interview_rounds or LEGACY_ROUNDS]


def round_key(name):
    if "coding" in name.lower():
        return "coding"
    for kind, title in ROUND_NAMES.items():
        if name.casefold() in (kind, title.casefold()):
            return kind
    return "round:" + name


def required_sets(job):
    return list(dict.fromkeys([*(job.assessment_plan or DEFAULT_PLAN), *map(round_key, round_names(job))]))


def questions_for(job, key):
    if key == "coding":
        return job.coding_questions or []
    return (job.question_bank or {}).get(key, [])


def missing_sets(job):
    return [key for key in required_sets(job) if not questions_for(job, key)]


def save_bank(job, **changes):
    job.question_bank = {**(job.question_bank or {}), **changes, "version": uuid4().hex}


def timed_questions(job, candidate_id, name):
    items = list(questions_for(job, round_key(name)))
    if not items:
        raise HTTPException(409, "This assessment is not prepared yet. Contact the hiring team.")
    # Use the same permutation for retries, reconnects and server-side grading.
    random.Random(f"{job.id}:{candidate_id}:{name}").shuffle(items)
    return items


async def locked(db: AsyncSession, job: JobPostingModel) -> bool:
    if job.questions_locked:
        return True
    # Include attempts made before the job lock was introduced.
    for model in (CandidateScreeningAssessmentModel, RoundScoreModel):
        if await db.scalar(select(model.candidate_id).where(model.job_id == job.id).limit(1)):
            return True
    return False


async def serialize_change(db: AsyncSession, job: JobPostingModel, *, starting=False):
    """Serialize edits and first use on SQLite as well as databases with row locks."""
    await db.execute(
        update(JobPostingModel).where(JobPostingModel.id == job.id)
        .values(questions_locked=True if starting else JobPostingModel.questions_locked)
        .execution_options(synchronize_session=False)
    )
    await db.refresh(job)


def check_version(job, version):
    if version != (job.question_bank or {}).get("version"):
        raise HTTPException(409, "These questions changed. Reload the job before saving.")
