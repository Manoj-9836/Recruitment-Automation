import asyncio
import hashlib
import json
from contextlib import asynccontextmanager
from sqlalchemy import text
from app.services.connected_accounts import _cipher
import structlog
from datetime import datetime, timezone
from app.db.session import AsyncSessionLocal, engine
from app.services.application_decisions import decision_worker, queue_decisions
from app.db.models.recruitment import CandidateModel, JobPostingModel
from sqlalchemy import select
from app.services.ai_orchestration import run_candidate_application_ai, CandidateApplicationPayload, extract_text_from_uploaded_document
from app.services.storage.supabase_storage import read_application_resume

logger = structlog.get_logger()

# Limit concurrent OpenRouter API calls to 5
MAX_CONCURRENT_JOBS = 5
_semaphore = asyncio.Semaphore(MAX_CONCURRENT_JOBS)
import time
from sqlalchemy import update, delete, func
from app.db.models.recruitment import WorkItem
from app.core.config import get_settings
from fastapi import HTTPException

_worker_tasks: list[asyncio.Task] = []
_wake = asyncio.Event()


async def enqueue_job(task_name, candidate_id, ai_payload_dict, *, db):
    # Persist before the candidate transaction commits. No unbounded in-memory tasks.
    if task_name != "process_candidate_application":
        raise ValueError("Unknown queue task")
    transaction = db.sync_session.get_transaction()
    if transaction is None or db.info.get("capacity_tx") is not transaction:
        if db.get_bind().dialect.name == "postgresql":
            await db.execute(text("SELECT pg_advisory_xact_lock(743120209)"))
        else:
            await db.execute(update(WorkItem).where(WorkItem.key == "").values(due=None))
        db.info["pending"] = await db.scalar(select(func.count()).select_from(WorkItem).where(
            WorkItem.kind == "application"))
        db.info["capacity_tx"] = db.sync_session.get_transaction()
    if db.info["pending"] >= get_settings().max_pending_jobs:
        raise HTTPException(503, "Application processing is busy. Please try again later.")
    db.info["pending"] += 1
    key = "application:" + candidate_id
    content = json.dumps(ai_payload_dict).encode()
    db.add(WorkItem(key=key, kind="application", due=int(time.time()),
                    payload={"envelope": _cipher(key, "application").encrypt(content).decode()}))
    _wake.set()


RUNNABLE = ("application", "screen", "publish", "booking")
LEASE = 900


async def claim(sessions, key=None, lease=LEASE, kinds=RUNNABLE):
    async with sessions() as db:
        now = int(time.time())
        due = (WorkItem.kind.in_(kinds), WorkItem.due <= now)
        if key is None:
            key = await db.scalar(select(WorkItem.key).where(*due)
                .order_by(WorkItem.due, WorkItem.key).limit(1).with_for_update(skip_locked=True))
            if not key:
                return None
        result = await db.execute(update(WorkItem).where(WorkItem.key == key, *due)
            .values(due=now + lease, attempts=WorkItem.attempts + 1))
        if not result.rowcount:
            return None
        item = await db.get(WorkItem, key)
        db.expunge(item)
        await db.commit()
        return item


def ownership(item):
    return (WorkItem.key == item.key, WorkItem.kind == item.kind,
            WorkItem.attempts == item.attempts, WorkItem.created_at == item.created_at)


async def owns(db, item):
    if item is None:
        return True
    # Fence results and keep ownership until the business transaction commits.
    lock = await db.execute(update(WorkItem).where(*ownership(item)).values(due=WorkItem.due))
    return bool(lock.rowcount)


@asynccontextmanager
async def renewable(sessions, item):
    async def heartbeat():
        while True:
            await asyncio.sleep(LEASE // 3)
            async with sessions() as db:
                renewed = await db.execute(update(WorkItem).where(*ownership(item))
                                           .values(due=int(time.time()) + LEASE))
                await db.commit()
                if not renewed.rowcount:
                    return
    task = asyncio.create_task(heartbeat())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def finish(sessions, item):
    async with sessions() as db:
        await db.execute(delete(WorkItem).where(*ownership(item)))
        await db.commit()


_resume_slots = asyncio.Semaphore(get_settings().resume_parallelism)


def extract_resume(candidate_id, source):
    name, data = read_application_resume(source["job"], candidate_id, source["url"])
    if hashlib.sha256(data).hexdigest() != source["sha256"] or b"%PDF-" not in data[:1024]:
        raise ValueError("Stored resume did not match submission")
    return extract_text_from_uploaded_document(content=data, filename=name, content_type="application/pdf")


async def _process_candidate_application(candidate_id: str, ai_payload_dict: dict, item=None):
    try:
        data = dict(ai_payload_dict)
        source = data.pop("resume_source", None)
        if source:
            async with _resume_slots:
                data["resume_text"] = await asyncio.to_thread(extract_resume, candidate_id, source)
        payload = CandidateApplicationPayload(**data)
        if not payload.jd_text.strip():
            raise ValueError("The job description has no readable text.")
        if not payload.resume_text.strip():
            raise ValueError("The résumé has no readable text.")

        # Use semaphore to limit concurrency
        async with _semaphore:
            ai_result = await run_candidate_application_ai(payload)
        
        # Update the database
        async with AsyncSessionLocal() as session:
            if not await owns(session, item):
                return
            candidate = await session.scalar(
                select(CandidateModel).where(CandidateModel.id == candidate_id).with_for_update()
            )
            if item and candidate and candidate.status != "processing":
                return
            if candidate:
                job = (
                    await session.get(JobPostingModel, candidate.job_id)
                    if candidate.job_id
                    else None
                )
                if ai_result.requires_review:
                    if candidate.status == "processing":
                        candidate.status = "analysis_failed"
                        await session.commit()
                    return
                required_ats = job.required_ats if job else payload.required_ats
                initial_stage = (
                    candidate.pipeline_stage in (None, "Applied")
                    and candidate.status in ("processing", "pending")
                )
                rejected_by_ats = initial_stage and ai_result.ats_score < required_ats

                candidate.ats_score = ai_result.ats_score
                candidate.extracted_skills = ai_result.extracted_skills
                candidate.certifications = ai_result.certifications
                candidate.achievements = ai_result.achievements
                candidate.suitability = ai_result.suitability

                should_archive = (
                    candidate.pipeline_stage == "Archived"
                    or (job is not None and not job.is_active)
                    or rejected_by_ats
                )
                if should_archive:
                    if rejected_by_ats:
                        # Commit the decision email and the stage change together.
                        await queue_decisions(session, [candidate])
                    if candidate.pipeline_stage != "Archived":
                        candidate.revision += 1
                        candidate.pipeline_stage = "Archived"
                        candidate.stage_entered_at = datetime.now(timezone.utc)
                    candidate.status = "rejected" if rejected_by_ats or candidate.status == "rejected" else "pending"
                else:
                    if candidate.pipeline_stage is None and candidate.status in ("processing", "pending"):
                        candidate.revision += 1
                        candidate.pipeline_stage = "Applied"
                    if candidate.status == "processing":
                        candidate.status = "pending"
                
                # Update professional summary and experience if originally missing
                if ai_result.professional_summary and not candidate.professional_summary:
                    candidate.professional_summary = ai_result.professional_summary
                if ai_result.experience_summary and (candidate.experience == "Not specified" or not candidate.experience):
                    candidate.experience = ai_result.experience_summary
                
                if ai_result.linkedin_url and not candidate.linkedin_url:
                    candidate.linkedin_url = ai_result.linkedin_url
                if ai_result.github_url and not candidate.github_url:
                    candidate.github_url = ai_result.github_url
                if ai_result.portfolio_url and not candidate.portfolio_url:
                    candidate.portfolio_url = ai_result.portfolio_url
                
                resolved_projects = [p.model_dump() for p in ai_result.projects] if ai_result.projects else []
                if resolved_projects and not candidate.projects:
                    candidate.projects = resolved_projects

                await session.commit()
            else:
                logger.warning(f"Candidate {candidate_id} not found in DB.")
                
    except Exception as e:
        if isinstance(e, OSError) and item and item.attempts < 4:
            raise  # Transient storage failures use the normal leased retry path.
        logger.error("analysis_failed", error_type=type(e).__name__)
        try:
            async with AsyncSessionLocal() as session:
                if not await owns(session, item):
                    return
                candidate = await session.scalar(
                    select(CandidateModel).where(CandidateModel.id == candidate_id).with_for_update()
                )
                if candidate and candidate.status == "processing":
                    candidate.status = "analysis_failed"
                    await session.commit()
        except Exception as status_error:
            logger.error(
                "analysis_status_failed", error_type=type(status_error).__name__,
            )
            raise


async def dispatch(item):
    async with renewable(AsyncSessionLocal, item):
        if item.kind == "screen":
            from app.api.v1.screening import _run_assessment_evaluation
            await _run_assessment_evaluation(**item.payload, session_factory=AsyncSessionLocal, lease=item)
        elif item.kind in ("publish", "booking"):
            from app.services.operations import execute
            await execute(item, AsyncSessionLocal)
            return
        else:
            candidate_id = item.key.split(":", 1)[1]
            async with AsyncSessionLocal() as db:
                active = await db.scalar(select(CandidateModel.status).where(CandidateModel.id == candidate_id))
            if active == "processing":
                from app.services.maintenance import record_queue_delay
                record_queue_delay(item.created_at)
                if item.created_at:
                    logger.info("application_dispatch", attempt=item.attempts,
                                age_ms=round((time.time() - item.created_at.replace(tzinfo=timezone.utc).timestamp()) * 1000))
                payload = item.payload
                if "envelope" in payload:
                    payload = json.loads(_cipher(item.key, "application").decrypt(payload["envelope"].encode()))
                await _process_candidate_application(candidate_id, payload, item)
        await finish(AsyncSessionLocal, item)


async def _worker(kinds, recover=False):
    if recover and "mail" in kinds:
        from app.services.recruiter_notifications import recover_notices
        try:
            await recover_notices()
        except Exception as exc:
            logger.error("notice_recovery_failed", error_type=type(exc).__name__)
    next_recovery = time.monotonic() + 30
    next_cleanup = 0
    while True:
        item = None
        try:
            if recover and "mail" in kinds and time.monotonic() >= next_cleanup:
                from app.services.maintenance import prune
                next_cleanup = time.monotonic() + 300
                await prune(AsyncSessionLocal)
            if recover and "mail" in kinds and time.monotonic() >= next_recovery:
                next_recovery = time.monotonic() + 30
                await recover_notices()
            if "mail" in kinds:
                from app.services.mail_outbox import deliver
                async with AsyncSessionLocal() as db:
                    key = await db.scalar(select(WorkItem.key).where(
                        WorkItem.kind == "mail", WorkItem.due <= int(time.time())
                    ).order_by(WorkItem.due).limit(1))
                if key:
                    await deliver(engine, key)
                    continue
            if kinds.intersection(RUNNABLE):
                item = await claim(AsyncSessionLocal, kinds=tuple(kinds.intersection(RUNNABLE)))
                if item:
                    await dispatch(item)
                    continue
        except Exception as exc:
            logger.error("work_dispatch_failed", error_type=type(exc).__name__, kind=item.kind if item else None)
            if item:
                try:
                    async with AsyncSessionLocal() as db:
                        values = (dict(kind="dead_" + item.kind, due=None) if item.attempts >= 4
                                  else dict(due=int(time.time()) + 15 * 2 ** item.attempts))
                        await db.execute(update(WorkItem).where(*ownership(item)).values(**values))
                        await db.commit()
                except Exception:
                    logger.error("work_reschedule_failed")
        try:
            await asyncio.wait_for(_wake.wait(), timeout=3)
            _wake.clear()
        except TimeoutError:
            pass


def start_workers():
    global _wake
    settings = get_settings()
    kinds = set(settings.worker_kinds.split(","))
    if not kinds.issubset({*RUNNABLE, "mail", "decision"}):
        raise ValueError("Unknown worker kind")
    _wake = asyncio.Event()
    if kinds - {"decision"}:
        _worker_tasks.extend(asyncio.create_task(_worker(kinds, i == 0)) for i in range(settings.worker_concurrency))
    if "decision" in kinds:
        _worker_tasks.append(asyncio.create_task(decision_worker(engine)))


async def stop_workers():
    for task in _worker_tasks:
        task.cancel()
    await asyncio.gather(*_worker_tasks, return_exceptions=True)
    _worker_tasks.clear()


def workers_ready():
    return bool(_worker_tasks) and all(not task.done() for task in _worker_tasks)
