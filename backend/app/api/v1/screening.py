from __future__ import annotations

from app.api.v1.coding.executor import evaluate_submission

import logging
import random
from datetime import datetime, timezone
from typing import Literal

from app.core.config import get_settings
from app.db.models.recruitment import WorkItem
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import String, cast, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai.pipelines.screening_assessments import (
    ASSESSMENT_TITLES,
    QUESTION_COUNTS,
    AssessmentType,
    grade_coding_answers,
    summarize_assessment,
)
from ai.providers.candidate_evaluation import OpenRouterError
from app.api.dependencies import AuthenticatedPrincipal, get_current_principal, require_hr
from app.db.models.recruitment import (
    CandidateModel,
    CandidateScreeningAssessmentModel,
    JobPostingModel,
)
from app.db.session import get_db_session
from app.services.mail_outbox import queue_mail, deliver
from app.services import job_questions

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/screening", tags=["screening"])
DEFAULT_ASSESSMENT_PLAN: list[AssessmentType] = ["aptitude", "verbal", "coding"]
_active_assessment_evaluations: set[tuple[str, str]] = set()


class ScreeningAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    questionId: str = Field(min_length=1, max_length=80)
    choiceIndex: int | None = Field(default=None, ge=0, le=3)
    code: str | None = Field(default=None, max_length=20000)
    language: Literal["c", "cpp", "java", "python", "javascript"] = "python"


class ProctorSignal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal[
        "noise",
        "multiple_people",
        "mobile_phone",
        "tab_switch",
        "fullscreen_exit",
    ]
    occurredAt: datetime
    message: str = Field(default="", max_length=240)


class ScreeningSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: list[ScreeningAnswer] = Field(min_length=1, max_length=53)
    proctorSignals: list[ProctorSignal] = Field(default_factory=list, max_length=100)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _public_sections(sections: list[dict]) -> list[dict]:
    result = []
    for section in sections:
        questions = []
        for question in section.get("questions", []):
            public_question = {
                "id": question["id"],
                "prompt": question["prompt"],
            }
            if "options" in question:
                public_question["options"] = question["options"]
            if "title" in question:
                public_question["title"] = question["title"]
                public_question["starter_code"] = question.get("starter_code", "")
                cases = question.get("test_cases", [])
                public_question["test_cases"] = cases[:1] if len(cases) > 1 else []
            questions.append(public_question)
        result.append(
            {
                "type": section["type"],
                "title": section["title"],
                "questions": questions,
            }
        )
    return result


def _assessment_response(assessment: CandidateScreeningAssessmentModel | None, plan: list[str], job=None) -> dict:
    counts = dict(QUESTION_COUNTS)
    if job and job.coding_questions:
        counts["coding"] = len(job.coding_questions)
    if assessment:
        counts.update({section["type"]: len(section["questions"]) for section in assessment.questions})
    if assessment is None:
        return {
            "exists": False,
            "status": None,
            "generationStatus": "idle",
            "generationError": None,
            "evaluationError": None,
            "plan": [
                {"type": kind, "title": ASSESSMENT_TITLES[kind], "questionCount": counts[kind]}
                for kind in plan
            ],
            "sections": [],
            "scorecard": None,
            "analysis": None,
            "proctorSignals": [],
            "completedAt": None,
        }
    submitted = assessment.answers is not None
    return {
        "exists": True,
        "status": "submitted" if submitted else assessment.status,
        "generationStatus": "idle" if submitted else assessment.generation_status,
        "generationError": None if submitted else assessment.generation_error,
        "evaluationError": None,
        "plan": [] if submitted else [
            {"type": kind, "title": ASSESSMENT_TITLES[kind], "questionCount": counts[kind]}
            for kind in plan
        ],
        "sections": [] if submitted else _public_sections(assessment.questions),
        "scorecard": None,
        "analysis": None,
        "proctorSignals": [] if submitted else assessment.proctor_signals or [],
        "completedAt": None,
    }


async def _candidate_and_job(
    candidate_id: str,
    principal: AuthenticatedPrincipal,
    db: AsyncSession,
    *,
    require_screen_stage: bool,
    require_ats_threshold: bool = False,
) -> tuple[CandidateModel, JobPostingModel]:
    if principal.role != "candidate" or principal.subject_id != candidate_id:
        raise HTTPException(status_code=403, detail="Candidate access is limited to your own application.")
    candidate = await db.get(CandidateModel, candidate_id)
    if candidate is None or not candidate.job_id:
        raise HTTPException(status_code=404, detail="Candidate application not found.")
    job = await db.get(JobPostingModel, candidate.job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="The job for this application was not found.")
    if require_ats_threshold and candidate.ats_score < job.required_ats:
        raise HTTPException(status_code=403, detail="This application has not met the job's ATS threshold.")
    if require_screen_stage and candidate.pipeline_stage != "Screen":
        raise HTTPException(status_code=403, detail="Screening assessments are not currently available.")
    if candidate.authorization_status not in {"authorized", "credentials_sent", "portal_accessed"}:
        raise HTTPException(status_code=403, detail="Candidate portal access has not been authorized.")
    return candidate, job


@router.get("/candidate/{candidate_id}")
async def get_candidate_assessment(
    candidate_id: str,
    background: BackgroundTasks,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    candidate, job = await _candidate_and_job(
        candidate_id, principal, db, require_screen_stage=False
    )
    assessment = await db.get(
        CandidateScreeningAssessmentModel, (candidate_id, job.id)
    )
    if assessment is None and candidate.pipeline_stage != "Screen":
        raise HTTPException(status_code=403, detail="Screening assessments are not currently available.")
    plan = job.assessment_plan or DEFAULT_ASSESSMENT_PLAN
    if assessment is not None and assessment.status == "evaluating":
        _schedule_assessment_evaluation(
            background,
            candidate_id,
            job.id,
            async_sessionmaker(bind=db.bind, expire_on_commit=False),
        )
    return _assessment_response(assessment, plan, job)


@router.post("/candidate/{candidate_id}/start")
@router.post("/candidate/{candidate_id}/next", include_in_schema=False)
async def start_candidate_assessment(
    candidate_id: str,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    _, job = await _candidate_and_job(
        candidate_id, principal, db, require_screen_stage=True, require_ats_threshold=True
    )
    await job_questions.serialize_change(db, job, starting=True)
    if not job.is_active:
        raise HTTPException(403, "This job is no longer active.")
    plan = job.assessment_plan or DEFAULT_ASSESSMENT_PLAN
    assessment = await db.get(CandidateScreeningAssessmentModel, (candidate_id, job.id))
    if assessment and assessment.answers is not None:
        raise HTTPException(409, "This screening assessment has already been submitted.")
    if assessment is None:
        assessment = CandidateScreeningAssessmentModel(
            candidate_id=candidate_id, job_id=job.id, questions=[],
            proctor_signals=[], started_at=_utcnow(),
        )
        db.add(assessment)

    # Keep every existing section (and its draft answer IDs) for a resumed test.
    sections = list(assessment.questions)
    if [s["type"] for s in sections] != plan[:len(sections)]:
        raise HTTPException(409, "The assessment plan has changed. Contact the hiring team.")
    for kind in plan[len(sections):]:
        items = list(job_questions.questions_for(job, kind))
        if not items:
            raise HTTPException(409, "This assessment is not prepared yet. Contact the hiring team.")
        random.shuffle(items)
        sections.append({"type": kind, "title": ASSESSMENT_TITLES[kind], "questions": items})
    assessment.questions = sections
    assessment.status = "ready"
    assessment.generation_status = "idle"
    assessment.generation_error = None
    await db.commit()
    return _assessment_response(assessment, plan, job)


@router.post("/candidate/{candidate_id}/submit")
async def submit_candidate_assessment(
    candidate_id: str,
    body: ScreeningSubmitRequest,
    background: BackgroundTasks,
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    candidate, job = await _candidate_and_job(
        candidate_id, principal, db, require_screen_stage=False
    )
    assessment = await db.get(
        CandidateScreeningAssessmentModel, (candidate_id, job.id)
    )
    if assessment is None:
        raise HTTPException(status_code=409, detail="There is no active screening assessment to submit.")
    if assessment.status == "evaluating":
        return _assessment_response(assessment, job.assessment_plan or DEFAULT_ASSESSMENT_PLAN)
    if assessment.status != "ready":
        raise HTTPException(status_code=409, detail="This screening assessment cannot be submitted.")
    plan = job.assessment_plan or DEFAULT_ASSESSMENT_PLAN
    if assessment.generation_status == "generating" or len(assessment.questions) != len(plan):
        raise HTTPException(
            status_code=409,
            detail="All assigned screening tests must be prepared before submitting.",
        )

    answers = [answer.model_dump(exclude_none=True) for answer in body.answers]
    answer_ids = [answer["questionId"] for answer in answers]
    questions = [
        question
        for section in assessment.questions
        for question in section["questions"]
    ]
    expected_ids = {question["id"] for question in questions}
    if len(answer_ids) != len(set(answer_ids)) or set(answer_ids) != expected_ids:
        raise HTTPException(status_code=422, detail="Submit one answer for every assigned question.")
    answer_by_id = {answer["questionId"]: answer for answer in answers}
    for section in assessment.questions:
        for question in section["questions"]:
            answer = answer_by_id[question["id"]]
            if "options" in question and answer.get("choiceIndex") is None:
                raise HTTPException(status_code=422, detail="Choose an answer for each multiple-choice question.")
            if question.get("test_cases") and answer.get("language") not in {"c", "cpp", "java", "python", "javascript"}:
                raise HTTPException(422, detail="Choose a supported language for this executable question.")
            if "options" not in question and answer.get("code") is None:
                raise HTTPException(status_code=422, detail="Submit a code response for each coding question.")

    # Elect one submitting request before accepting answers or dispatching evaluation.
    model = CandidateScreeningAssessmentModel
    claim = await db.execute(update(model).where(model.candidate_id == candidate_id, model.job_id == job.id,
                                              model.status == "ready").values(status="evaluating"))
    if not claim.rowcount:
        raise HTTPException(409, "This assessment has already been submitted.")
    assessment.answers = answers
    assessment.proctor_signals = [
        signal.model_dump(mode="json") for signal in body.proctorSignals
    ]
    assessment.status = "evaluating"
    assessment.evaluation_error = None
    assessment.completed_at = None
    await queue_evaluation(db, candidate_id, job.id)
    mail_key = queue_mail(db, "submission", candidate.email.strip().lower(), candidate=candidate.id,
                          kwargs=dict(recipient_email=candidate.email, candidate_name=candidate.candidate_name,
                                      job_title=job.title))
    await db.commit()
    background.add_task(deliver, db.bind, mail_key)
    _schedule_assessment_evaluation(
        background,
        candidate_id,
        job.id,
        async_sessionmaker(bind=db.bind, expire_on_commit=False),
    )
    return _assessment_response(assessment, job.assessment_plan or DEFAULT_ASSESSMENT_PLAN)


async def _run_assessment_evaluation(
    candidate_id: str,
    job_id: str,
    session_factory: async_sessionmaker[AsyncSession],
    lease=None,
) -> None:
    from app.core.queue import owns
    async with session_factory() as db:
        assessment = await db.get(CandidateScreeningAssessmentModel, (candidate_id, job_id))
        candidate = await db.get(CandidateModel, candidate_id)
        job = await db.get(JobPostingModel, job_id)
        if (
            assessment is None
            or assessment.status != "evaluating"
            or candidate is None
            or job is None
            or assessment.answers is None
        ):
            return
        sections = assessment.questions
        answers = assessment.answers
        answer_by_id = {answer["questionId"]: answer for answer in answers}

    try:
        coding_questions = next(
            (section["questions"] for section in sections if section["type"] == "coding"),
            [],
        )
        coding_grades: dict[str, dict] = {}
        attempted_questions = [
            question
            for question in coding_questions
            if answer_by_id[question["id"]].get("code", "").strip()
        ]
        rubric_questions = [q for q in attempted_questions if not q.get("test_cases")]
        if rubric_questions:
            grades = await grade_coding_answers(rubric_questions, answers)
            coding_grades = {grade["questionId"]: grade for grade in grades}

        for question in attempted_questions:
            if question.get("test_cases"):
                answer = answer_by_id[question["id"]]
                result = await evaluate_submission("coding", answer["code"], question["test_cases"], language=answer.get("language", "python"))
                coding_grades[question["id"]] = {"score": result["score"], "feedback": f"{result['passed']} of {result['total']} test cases passed."}

        score_sections = []
        analysis_evidence = []
        weighted_score = 0.0
        total_questions = 0
        for section in sections:
            section_type = section["type"]
            question_results = []
            correct = 0
            score_sum = 0.0
            for question in section["questions"]:
                answer = answer_by_id[question["id"]]
                if "options" in question:
                    is_correct = answer["choiceIndex"] == question["correct_index"]
                    correct += int(is_correct)
                    question_results.append(
                        {"questionId": question["id"], "correct": is_correct}
                    )
                    analysis_evidence.append(
                        {
                            "section": section["title"],
                            "question": question["prompt"],
                            "candidateAnswer": question["options"][answer["choiceIndex"]],
                            "correctAnswer": question["options"][question["correct_index"]],
                            "correct": is_correct,
                        }
                    )
                else:
                    grade = coding_grades.get(
                        question["id"],
                        {"score": 0, "feedback": "No code was submitted for this question."},
                    )
                    score_sum += grade["score"]
                    question_results.append(
                        {
                            "questionId": question["id"],
                            "title": question["title"],
                            "score": grade["score"],
                            "feedback": grade["feedback"],
                        }
                    )
                    analysis_evidence.append(
                        {
                            "section": section["title"],
                            "question": question["title"],
                            "candidateCode": answer.get("code", ""),
                            "score": grade["score"],
                            "feedback": grade["feedback"],
                        }
                    )
            section_total = len(section["questions"])
            percentage = (
                round(correct / section_total * 100)
                if section_type != "coding"
                else round(score_sum / section_total)
            )
            score_sections.append(
                {
                    "type": section_type,
                    "name": section["title"],
                    "correct": correct if section_type != "coding" else None,
                    "total": section_total,
                    "percentage": percentage,
                    "questionResults": question_results,
                }
            )
            weighted_score += percentage * section_total
            total_questions += section_total

        overall_score = round(weighted_score / total_questions) if total_questions else 0
        analysis = await summarize_assessment(
            {
                "overallPercentage": overall_score,
                "sections": [
                    {"name": section["name"], "percentage": section["percentage"]}
                    for section in score_sections
                ],
                "responses": analysis_evidence,
            }
        )
        async with session_factory() as db:
            if not await owns(db, lease):
                return
            assessment = await db.get(
                CandidateScreeningAssessmentModel, (candidate_id, job_id)
            )
            if assessment is None or assessment.status != "evaluating":
                return
            assessment.scorecard = {
                "overallPercentage": overall_score,
                "sections": score_sections,
            }
            assessment.ai_analysis = analysis
            assessment.status = "completed"
            assessment.evaluation_error = None
            assessment.completed_at = _utcnow()
            await db.commit()

    except Exception as exc:
        logger.exception("Could not evaluate screening assessment for candidate=%s", candidate_id)
        async with session_factory() as db:
            if not await owns(db, lease):
                return
            assessment = await db.get(
                CandidateScreeningAssessmentModel, (candidate_id, job_id)
            )
            if assessment is not None and assessment.status == "evaluating":
                assessment.status = "failed"
                assessment.evaluation_error = (
                    "Provider unavailable. Retry the assessment evaluation."
                    if isinstance(exc, OpenRouterError)
                    else "Assessment evaluation failed. Please contact the hiring team."
                )
                await db.commit()


async def queue_evaluation(db, candidate_id, job_id):
    import time
    await db.merge(WorkItem(key=f"screen:{candidate_id}:{job_id}", kind="screen",
                            payload=dict(candidate_id=candidate_id, job_id=job_id),
                            due=int(time.time()), attempts=0))


async def _run_assessment_evaluation_task(
    candidate_id: str,
    job_id: str,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    key = (candidate_id, job_id)
    try:
        from app.core.queue import claim, finish, renewable
        item = await claim(session_factory, f"screen:{candidate_id}:{job_id}")
        if item:
            async with renewable(session_factory, item):
                await _run_assessment_evaluation(candidate_id, job_id, session_factory, lease=item)
            await finish(session_factory, item)
    finally:
        _active_assessment_evaluations.discard(key)


def _schedule_assessment_evaluation(
    background: BackgroundTasks,
    candidate_id: str,
    job_id: str,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    key = (candidate_id, job_id)
    if not get_settings().embedded_workers or len(_active_assessment_evaluations) >= get_settings().worker_concurrency:
        return
    if key in _active_assessment_evaluations:
        return
    _active_assessment_evaluations.add(key)
    background.add_task(
        _run_assessment_evaluation_task,
        candidate_id,
        job_id,
        session_factory,
    )


def _current_assessments():
    assessment = CandidateScreeningAssessmentModel
    return select(assessment).join(
        CandidateModel,
        (CandidateModel.id == assessment.candidate_id) & (CandidateModel.job_id == assessment.job_id),
    )


@router.get("/failed-evaluations", dependencies=[Depends(require_hr)])
async def failed_evaluations(db: AsyncSession = Depends(get_db_session)) -> list[str]:
    """Return only IDs for the Debrief queue. Do not load answers or scorecards."""
    assessment = CandidateScreeningAssessmentModel
    query = _current_assessments().with_only_columns(assessment.candidate_id).where(
        assessment.status == "failed",
        # Unsubmitted assessments can contain SQL NULL or JSON null.
        cast(assessment.answers, String) != "null",
    )
    return list(await db.scalars(query))


@router.get("/candidates/{candidate_id}/scorecard", dependencies=[Depends(require_hr)])
async def get_candidate_scorecard(
    candidate_id: str,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    assessment = await db.scalar(
        _current_assessments().where(CandidateScreeningAssessmentModel.candidate_id == candidate_id)
    )
    if (
        assessment is None
        or assessment.status not in {"evaluating", "completed", "failed"}
        or (assessment.status == "failed" and assessment.answers is None)
    ):
        raise HTTPException(status_code=404, detail="No submitted screening assessment was found.")
    if assessment.status == "evaluating":
        _schedule_assessment_evaluation(
            background,
            candidate_id,
            assessment.job_id,
            async_sessionmaker(bind=db.bind, expire_on_commit=False),
        )
    job = await db.get(JobPostingModel, assessment.job_id)
    return {
        "candidateId": candidate_id,
        "jobId": assessment.job_id,
        "jobTitle": job.title if job else "",
        "status": assessment.status,
        "scorecard": assessment.scorecard,
        "analysis": assessment.ai_analysis,
        "evaluationError": assessment.evaluation_error,
        "proctorSignals": assessment.proctor_signals or [],
        "completedAt": assessment.completed_at.isoformat() if assessment.completed_at else None,
    }


@router.post(
    "/candidates/{candidate_id}/scorecard/retry",
    dependencies=[Depends(require_hr)],
)
async def retry_candidate_scorecard(
    candidate_id: str,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    assessment = await db.scalar(
        _current_assessments().where(CandidateScreeningAssessmentModel.candidate_id == candidate_id)
    )
    if assessment is None or assessment.answers is None:
        raise HTTPException(
            status_code=404, detail="No submitted screening assessment was found."
        )
    # Only one reviewer can claim this failed attempt, even across API workers.
    model = CandidateScreeningAssessmentModel
    claimed = await db.execute(
        update(model)
        .where(
            model.candidate_id == candidate_id,
            model.job_id == assessment.job_id,
            model.status == "failed",
        )
        .values(status="evaluating", evaluation_error=None, scorecard=None, ai_analysis=None, completed_at=None)
    )
    if claimed.rowcount != 1:
        raise HTTPException(
            status_code=409,
            detail="Only failed screening evaluations can be retried.",
        )
    await queue_evaluation(db, candidate_id, assessment.job_id)
    await db.commit()
    return await get_candidate_scorecard(candidate_id, background, db)
