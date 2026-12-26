import asyncio
from datetime import date
from zoneinfo import ZoneInfo
from pydantic import EmailStr
from urllib.parse import urlsplit
from fastapi import Header, Query
from app.services import operations, resume_upload
from sqlalchemy.orm import defer, load_only
from sqlalchemy.exc import IntegrityError
from app.db.models.recruitment import WorkItem
import hashlib
import json
import logging
from datetime import datetime, timezone
import re
import zipfile
from io import BytesIO
from pathlib import Path
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from app.services import job_questions as questions
from app.services.application_decisions import queue_decisions
from fastapi import APIRouter, BackgroundTasks
from fastapi import Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.api.dependencies import AuthenticatedPrincipal, get_current_principal, require_hr
from app.db.models.recruitment import JobPostingModel
from app.db.models.recruitment import CandidateModel
from app.db.session import get_db_session
from app.schemas.recruitment import (
    CandidateGender,
    JobPostingBulkUpsertRequest,
    JobPostingListResponse,
    JobPostingPublicResponse,
)
from app.services.ai_orchestration import (
    CandidateApplicationPayload,
    extract_text_from_uploaded_document,
)
from app.services.storage import normalize_filename, upload_bytes


def _normalize_application_url(value: str) -> str:
    link = value.strip()
    if not link:
        return ""
    if not re.match(r"^[a-z][a-z0-9+.-]*://", link, re.IGNORECASE):
        link = "https://" + link
    parts = urlsplit(link)
    if len(link) > 2048 or parts.scheme.lower() not in ("https", "http") or not parts.hostname or parts.username:
        raise ValueError()
    return link


from app.db.models.recruitment import RecruiterNoticeModel
from app.services.recruiter_notifications import queue_notices, deliver_after_save
from app.services.recruiter_assignments import parse_assignments, replace_assignments, assignment_map, remove_assignments
from ai.pipelines.screening_assessments import generate_screening_questions
from ai.providers.candidate_evaluation import OpenRouterError

DEFAULT_ASSESSMENT_PLAN = ["aptitude", "verbal", "coding"]
ASSESSMENT_TYPES = set(DEFAULT_ASSESSMENT_PLAN)
logger = logging.getLogger(__name__)


def _to_response_item(item: JobPostingModel, assignments=()) -> dict:
    settings = get_settings()
    apply_slug = item.apply_slug or f"{_slugify(item.title)}-{item.id[-6:]}"
    apply_link = f"{settings.frontend_base_url.rstrip('/')}/?apply={apply_slug}"
    # Normalize interview rounds to a list of dicts. Older DB entries may store
    # interview rounds as simple strings (e.g. "Aptitude Round"). The
    # response schema expects a list of objects (dicts), so convert strings to
    # {'name': <round_name>} to preserve compatibility.
    raw_rounds = item.interview_rounds or []
    normalized_rounds: list[dict] = []
    if isinstance(raw_rounds, list):
        for r in raw_rounds:
            if isinstance(r, dict):
                normalized_rounds.append(r)
            elif isinstance(r, str):
                normalized_rounds.append({"name": r})
            else:
                # Fallback: coerce to string under 'name'
                normalized_rounds.append({"name": str(r)})

    return {
        "id": item.id,
        "assignments": list(assignments),
        "title": item.title,
        "department": item.department,
        "location": item.location,
        "workType": item.work_type,
        "experienceMin": item.experience_min,
        "experienceMax": item.experience_max,
        "salaryCurrency": item.salary_currency,
        "salaryMin": item.salary_min,
        "salaryMax": item.salary_max,
        "applicationDeadline": item.application_deadline,
        "requiredAts": item.required_ats,
        "jdFileName": item.jd_file_name,
        "jdFileUrl": item.jd_file_url,
        "applySlug": apply_slug,
        "applyLink": apply_link,
        "isActive": item.is_active,
        "interviewRounds": normalized_rounds,
        "assessmentPlan": item.assessment_plan or DEFAULT_ASSESSMENT_PLAN,
    }


def _parse_assessment_plan(value: str) -> list[str]:
    try:
        plan = json.loads(value or json.dumps(DEFAULT_ASSESSMENT_PLAN))
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="Assessment plan must be valid JSON.") from exc
    if (
        not isinstance(plan, list)
        or not 1 <= len(plan) <= len(ASSESSMENT_TYPES)
        or any(not isinstance(item, str) or item not in ASSESSMENT_TYPES for item in plan)
        or len(set(plan)) != len(plan)
    ):
        raise HTTPException(
            status_code=422,
            detail="Choose one or more distinct assessment types: aptitude, verbal, coding.",
        )
    return plan


async def _archive_job_candidates(db: AsyncSession, job_id: str) -> list[str]:
    candidate_ids = list(
        (
            await db.scalars(
                select(CandidateModel.id)
                .where(CandidateModel.job_id == job_id)
                .order_by(CandidateModel.id)
            )
        ).all()
    )
    if candidate_ids:
        from app.api.v1.candidates.router import ensure_no_bookings
        for offset in range(0, len(candidate_ids), 500):
            await ensure_no_bookings(db, candidate_ids[offset:offset + 500])
        # Job closure also archives hires. Preserve that distinction for later cleanup.
        hires = await db.scalars(select(CandidateModel).where(
            CandidateModel.job_id == job_id, CandidateModel.pipeline_stage == "Hired"
        ))
        await queue_decisions(db, hires)
        await db.execute(
            update(CandidateModel)
            .where(CandidateModel.job_id == job_id)
            .values(
                revision=CandidateModel.revision + 1,
                pipeline_stage="Archived",
                stage_entered_at=datetime.now(timezone.utc),
            )
        )
    return candidate_ids


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "job"


def _try_upload_bytes(*, bucket: str, destination_path: str, content: bytes, content_type: str | None) -> str | None:
    try:
        return upload_bytes(
            bucket=bucket,
            destination_path=destination_path,
            content=content,
            content_type=content_type,
        )
    except (RuntimeError, OSError) as exc:
        raise HTTPException(503, "Document storage is unavailable. Please retry.") from exc


MAX_DOCUMENT = resume_upload.MAX_DOCUMENT


async def document(upload):
    data = await upload.read(MAX_DOCUMENT + 1)
    if len(data) > MAX_DOCUMENT:
        raise HTTPException(413, "Documents must be 8 MB or smaller.")
    if not data or ((upload.filename or "").lower().endswith(".pdf") and b"%PDF-" not in data[:1024]):
        raise HTTPException(422, "Choose a valid, non-empty document.")
    return data


def deadline(value):
    if not value or not value.strip():
        return None
    try:
        return date.fromisoformat(value.strip()).isoformat()
    except ValueError:
        raise HTTPException(422, "Use a valid application deadline.")


def check_deadline(job):
    closing = deadline(job.application_deadline)
    if closing and closing < datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat():
        raise HTTPException(410, "The application deadline has passed.")


def _extract_candidate_name(*, resume_text: str, fallback_filename: str) -> str:
    for raw_line in resume_text.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip(" -_|")
        if not line:
            continue
        lowered = line.lower()
        if len(line) > 80 or lowered in {"resume", "curriculum vitae", "cv"}:
            continue
        if any(char.isalpha() for char in line):
            return line

    stem = Path(fallback_filename).stem.replace("_", " ").replace("-", " ").strip()
    return stem.title() if stem else "Bulk Candidate"


def _extract_email_from_text(text: str) -> str | None:
    match = re.search(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", text, flags=re.IGNORECASE)
    return match.group(0).lower() if match else None


def _parse_education_entries(value: str) -> list[str]:
    serialized = value.strip()
    if not serialized:
        return []

    try:
        entries = json.loads(serialized)
    except json.JSONDecodeError:
        entries = None

    if isinstance(entries, list) and all(isinstance(item, str) for item in entries):
        return [item.strip() for item in entries if item.strip()]
    return [item.strip() for item in serialized.split(",") if item.strip()]


def _require_extracted_text(text: str, document_name: str) -> str:
    extracted = text.strip()
    if not extracted:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Could not read text from the {document_name} PDF. Upload a text-based PDF and try again.",
        )
    return extracted


async def _expand_bulk_resume_files(files: list[UploadFile]) -> list[tuple[str, bytes, str | None]]:
    documents: list[tuple[str, bytes, str | None]] = []
    expanded = 0
    allowed_extensions = {".pdf", ".txt"}

    for upload in files:
        if not upload.filename:
            continue

        file_name = upload.filename.strip()
        if file_name.lower().endswith(".zip"):
            archive_bytes = await upload.read(16 * 1024 * 1024 + 1)
            if len(archive_bytes) > 16 * 1024 * 1024:
                raise HTTPException(413, "ZIP exceeds 16 MB.")
            try:
                with zipfile.ZipFile(BytesIO(archive_bytes)) as archive:
                    if len(archive.infolist()) > 150:
                        raise HTTPException(413, "Too many archive entries.")
                    for member in archive.infolist():
                        if member.is_dir():
                            continue
                        member_name = Path(member.filename).name
                        if not member_name or Path(member_name).suffix.lower() not in allowed_extensions:
                            continue
                        expanded += member.file_size
                        if (len(documents) >= 100 or member.file_size > MAX_DOCUMENT or
                                expanded > 32 * 1024 * 1024 or member.file_size > 100 * max(1, member.compress_size)):
                            raise HTTPException(413, "Archive exceeds document limits.")
                        data = await asyncio.to_thread(archive.read, member)
                        if member_name.lower().endswith(".pdf") and b"%PDF-" not in data[:1024]:
                            raise HTTPException(422, "Invalid PDF in archive.")
                        documents.append((member_name, data, None))
            except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Bulk resume archive '{file_name}' is not a valid ZIP file.",
                ) from exc
            continue

        if Path(file_name).suffix.lower() not in allowed_extensions:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bulk resumes must be PDF, TXT, or ZIP files.",
            )

        data = await document(upload)
        expanded += len(data)
        if len(documents) >= 100 or expanded > 32 * 1024 * 1024:
            raise HTTPException(413, "Too many documents or total size too large.")
        documents.append((file_name, data, upload.content_type))

    return documents


def _build_bulk_candidate_record(
    *,
    job: JobPostingModel,
    file_name: str,
    content: bytes,
    content_type: str | None,
    candidate_id=None, resume_url=None,
) -> tuple[CandidateModel, dict]:
    candidate_id = candidate_id or f"cand-{uuid4().hex[:12]}"
    resume_name = normalize_filename(file_name)
    resume_path = f"applications/{job.id}/{candidate_id}/resume-{resume_name}"

    resume_url = resume_url or _try_upload_bytes(
        bucket=get_settings().supabase_application_bucket,
        destination_path=resume_path,
        content=content,
        content_type=content_type,
    )

    resume_text = extract_text_from_uploaded_document(
        content=content,
        filename=resume_name,
        content_type=content_type,
    )
    candidate_name = _extract_candidate_name(resume_text=resume_text, fallback_filename=file_name)
    email = _extract_email_from_text(resume_text) or f"{candidate_id}@bulk.local"

    ai_payload = CandidateApplicationPayload(
        job_title=job.title,
        required_ats=job.required_ats,
        jd_text=(job.jd_text or "").strip(),
        candidate_name=candidate_name,
        email=email,
        phone="",
        location="",
        total_experience="",
        current_company="",
        linkedin_url="",
        portfolio_url="",
        education="",
        professional_summary="",
        resume_text=resume_text,
    )

    candidate = CandidateModel(
        id=candidate_id,
        job_id=job.id,
        applied_at=datetime.now(timezone.utc),
        stage_entered_at=datetime.now(timezone.utc),
        pipeline_stage="Applied",
        candidate_name=candidate_name,
        job_role=job.title,
        ats_score=0,
        extracted_skills=[],
        certifications=[],
        achievements=[],
        experience="Not specified",
        suitability=0,
        status="processing",
        email=email,
        phone=None,
        location=None,
        education=None,
        languages=["English"],
        professional_summary=None,
        projects=None,
        zoom_link=None,
        linkedin_url=None,
        github_url=None,
        portfolio_url=None,
        current_company=None,
        profile_photo_url=None,
        resume_file_url=resume_url,
    )

    return candidate, ai_payload.model_dump()


async def _prepare_bulk_resume_candidates(
    *,
    job: JobPostingModel,
    bulk_resumes: list[UploadFile],
) -> list[tuple[CandidateModel, dict]]:
    documents = await _expand_bulk_resume_files(bulk_resumes)
    async def prepare(name, content, kind):
        async with _document_slots:
            return await asyncio.to_thread(_build_bulk_candidate_record, job=job, file_name=name,
                                           content=content, content_type=kind)
    return list(await asyncio.gather(*(prepare(*entry) for entry in documents)))


_document_slots = asyncio.Semaphore(3)

router = APIRouter(prefix="/jobs", tags=["jobs"])


@router.get("/health")
async def jobs_health() -> dict[str, str]:
    return {"module": "jobs", "status": "ok"}


@router.get("", response_model=JobPostingListResponse)
async def get_jobs(
    after: str | None = Query(None, max_length=64),
    limit: int = Query(100, ge=1, le=500),
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> JobPostingListResponse:
    stmt = select(JobPostingModel).options(defer(JobPostingModel.jd_text),
        defer(JobPostingModel.coding_questions), defer(JobPostingModel.question_bank))
    if after:
        stmt = stmt.where(JobPostingModel.id > after)
    if principal.role == "candidate":
        candidate_roles = select(CandidateModel.job_id).where(
            CandidateModel.email == principal.email,
            CandidateModel.authorization_status.in_(["authorized", "credentials_sent", "portal_accessed"])
        )
        stmt = stmt.where(JobPostingModel.id.in_(candidate_roles))
    stmt = stmt.order_by(JobPostingModel.id.asc()).limit(limit + 1)
    result = await db.execute(stmt)
    items = result.scalars().all()
    cursor = items[limit-1].id if len(items) > limit else None
    items = items[:limit]
    teams = await assignment_map(db, [j.id for j in items]) if principal.role != "candidate" else {}
    return JobPostingListResponse(nextCursor=cursor, items=[_to_response_item(item, teams.get(item.id, [])) for item in items])


def _parse_rounds(value: str):
    try:
        rounds = json.loads(value or "[]")
    except ValueError:
        raise HTTPException(422, "Invalid interview rounds.")
    if not isinstance(rounds, list) or len(rounds) > 12:
        raise HTTPException(422, "Choose up to 12 interview rounds.")
    for entry in rounds:
        name = entry.get("name") if isinstance(entry, dict) else entry
        if not isinstance(name, str) or not name.strip() or len(name) > 255:
            raise HTTPException(422, "Each interview round needs a name.")
    return rounds


_generation_slots = asyncio.Semaphore(4)


async def _generate_sets(item, keys, *, exclude=None):
    if not keys:
        return {}
    if not (item.jd_text or "").strip():
        raise HTTPException(409, "Upload a readable job description before preparing questions.")

    async def generate(key):
        if key.startswith("round:"):
            return await generate_screening_questions(item.title, item.jd_text, "aptitude", round_name=key[6:])
        if exclude and key == "coding":
            return await generate_screening_questions(item.title, item.jd_text, key, exclude=exclude)
        return await generate_screening_questions(item.title, item.jd_text, key)

    try:
        async def bounded(key):
            async with _generation_slots:
                return await generate(key)
        async with asyncio.timeout(540):
            batches = await asyncio.gather(*(bounded(key) for key in keys))
        if not all(batches):
            raise OpenRouterError("Empty question set")
        return dict(zip(keys, batches))
    except Exception as exc:
        logger.exception("Question generation failed for job=%s", item.id)
        raise HTTPException(502, "Could not generate the assessment questions. Try again.") from exc


def _save_sets(item, batches):
    if "coding" in batches:
        item.coding_questions = batches.pop("coding")
        batches["alternatives"] = []
    questions.save_bank(item, **batches)


@router.get("/operations/{operation_id}")
async def operation_status(operation_id: str, principal=Depends(require_hr), db=Depends(get_db_session)):
    return await operations.status(db, principal.email, operation_id)


async def stage_documents(job_id, documents):
    async def stage(index, name, content, kind):
        cid = f"cand-{hashlib.sha256(f'{job_id}:{index}'.encode()).hexdigest()[:20]}"
        path = f"applications/{job_id}/{cid}/resume-{normalize_filename(name)}"
        async with _document_slots:
            url = await asyncio.to_thread(_try_upload_bytes, bucket=get_settings().supabase_application_bucket,
                                          destination_path=path, content=content, content_type=kind)
        return dict(candidate_id=cid, resume_url=url, file_name=name, content_type=kind)
    return await asyncio.gather(*(stage(i, *doc) for i, doc in enumerate(documents)))


async def publish_draft(db, draft):
    from app.services.storage.supabase_storage import read_application_resume
    from app.core.queue import enqueue_job
    item = JobPostingModel(**draft["job"])
    team = parse_assignments(draft["assignments"])
    _save_sets(item, await _generate_sets(item, questions.required_sets(item)))

    async def load(doc):
        async with _document_slots:
            _, data = await asyncio.to_thread(read_application_resume, item.id, doc["candidate_id"], doc["resume_url"])
            return await asyncio.to_thread(_build_bulk_candidate_record, job=item, content=data, **doc)

    prepared = await asyncio.gather(*(load(doc) for doc in draft["documents"]))
    db.add(item)
    await db.flush()
    await replace_assignments(db, item.id, team)
    for candidate, payload in prepared:
        db.add(candidate)
        await enqueue_job("process_candidate_application", candidate.id, payload, db=db)
    await queue_notices(db, item)
    return _to_response_item(item, [a.model_dump() for a in team])


@router.post("", response_model=dict, dependencies=[Depends(require_hr)])
async def create_job(
    background: BackgroundTasks,
    principal=Depends(require_hr),
    prefer: str = Header(""),
    request_key: str | None = Header(None, alias="Idempotency-Key", max_length=128),
    assignments: str = Form("[]"),
    title: str = Form(..., max_length=255, pattern=r"\S"),
    department: str = Form("Engineering", max_length=128),
    location: str = Form("Remote", max_length=255),
    workType: str = Form("Full-time", max_length=64),
    experienceMin: int | None = Form(default=None, le=2147483647),
    experienceMax: int | None = Form(default=None, le=2147483647),
    salaryCurrency: str | None = Form(default=None, max_length=16, pattern=r"^[a-zA-Z]*$"),
    salaryMin: int | None = Form(default=None, le=2147483647),
    salaryMax: int | None = Form(default=None, le=2147483647),
    applicationDeadline: str | None = Form(default=None),
    requiredAts: int = Form(...),
    interviewRounds: str = Form("[]"),
    assessmentPlan: str = Form('["aptitude","verbal","coding"]'),
    jdFile: UploadFile | None = File(None),
    cloneFromJobId: str | None = Form(None, min_length=1, max_length=64),
    bulkResumes: list[UploadFile] | None = File(default=None),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    if requiredAts < 0 or requiredAts > 100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="requiredAts must be between 0 and 100")
    if experienceMin is not None and experienceMin < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="experienceMin must be 0 or greater")
    if experienceMax is not None and experienceMax < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="experienceMax must be 0 or greater")
    if experienceMin is not None and experienceMax is not None and experienceMin > experienceMax:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="experienceMin must be less than or equal to experienceMax")
    if salaryMin is not None and salaryMin < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="salaryMin must be 0 or greater")
    if salaryMax is not None and salaryMax < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="salaryMax must be 0 or greater")
    if salaryMin is not None and salaryMax is not None and salaryMin > salaryMax:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="salaryMin must be less than or equal to salaryMax")

    team = parse_assignments(assignments)
    job_id = f"job-{uuid4().hex[:10]}"
    apply_slug = f"{_slugify(title)[:240]}-{uuid4().hex[:8]}"
    source = await _admin_job(db, cloneFromJobId) if cloneFromJobId else None
    if source and title.strip().casefold() == source.title.strip().casefold():
        raise HTTPException(422, "Enter a different title for the cloned job.")
    if not jdFile and not source:
        raise HTTPException(422, "A PDF job description is required.")
    await db.commit()
    if jdFile:
        if not jdFile.filename or not jdFile.filename.lower().endswith(".pdf"):
            raise HTTPException(400, "JD must be a PDF")
        normalized_name = normalize_filename(jdFile.filename)
        jd_bytes = await document(jdFile)
        jd_text = _require_extracted_text(
            await asyncio.to_thread(extract_text_from_uploaded_document,
                content=jd_bytes, filename=normalized_name, content_type=jdFile.content_type),
            "job description",
        )
        document_fingerprint = hashlib.sha256(jd_bytes).hexdigest()
    else:
        # Job PDFs are immutable. Replacements are written to a fresh path.
        # Use the stored reference and text, never a client-supplied download URL.
        if not source.jd_file_name or not (source.jd_text or "").strip():
            raise HTTPException(422, "Upload a replacement PDF for this job.")
        normalized_name, jd_text = source.jd_file_name, source.jd_text
        document_fingerprint = "clone:" + source.id

    async def save_description(new_id):
        if jdFile is None:
            return source.jd_file_url
        return await asyncio.to_thread(_try_upload_bytes, bucket=get_settings().supabase_jd_bucket,
            destination_path=f"jobs/{new_id}/{normalized_name}", content=jd_bytes, content_type=jdFile.content_type)

    assessment_plan = _parse_assessment_plan(assessmentPlan)
    rounds = _parse_rounds(interviewRounds)
    if source and rounds == questions.planned_rounds(source.assessment_plan or DEFAULT_ASSESSMENT_PLAN):
        rounds = questions.planned_rounds(assessment_plan)
    item = JobPostingModel(
        id=job_id,
        title=title.strip(),
        department=department.strip() or None,
        location=location.strip() or None,
        work_type=workType.strip() or None,
        experience_min=experienceMin,
        experience_max=experienceMax,
        salary_currency=(salaryCurrency.strip().upper() if salaryCurrency else None),
        salary_min=salaryMin,
        salary_max=salaryMax,
        application_deadline=deadline(applicationDeadline),
        required_ats=requiredAts,
        jd_file_name=normalized_name,
        jd_text=jd_text or None,
        apply_slug=apply_slug,
        is_active=True,
        interview_rounds=rounds or questions.planned_rounds(assessment_plan),
        assessment_plan=assessment_plan,
    )
    if prefer == "respond-async":
        key = operations.identity("publish", principal.email, request_key)
        docs = await _expand_bulk_resume_files(bulkResumes) if bulkResumes else []
        attributes = {c.name: getattr(item, c.name) for c in item.__table__.columns
                      if c.name not in {"id", "apply_slug"} and getattr(item, c.name) is not None}
        fp = hashlib.sha256(json.dumps([attributes, assignments, document_fingerprint,
            [(n, hashlib.sha256(content).hexdigest()) for n, content, _ in docs]], sort_keys=True).encode()).hexdigest()
        previous = await db.get(WorkItem, key)
        if previous:
            if previous.payload["fingerprint"] != fp:
                raise HTTPException(409, "Use a new request key for changed details.")
            return operations.acknowledgement(key)
        await db.commit()
        suffix = hashlib.sha256((key + fp).encode()).hexdigest()[:20]
        job_id = "job-" + suffix
        url = await save_description(job_id)
        attributes.update(id=job_id, apply_slug=f"{_slugify(title)[:230]}-{suffix}", jd_file_url=url)
        documents = await stage_documents(job_id, docs)
        return await operations.enqueue(db, key, principal.email, fp,
            dict(job=attributes, assignments=assignments, documents=documents))
    _save_sets(item, await _generate_sets(item, questions.required_sets(item)))
    item.jd_file_url = await save_description(job_id)

    bulk_candidates: list[tuple[CandidateModel, dict]] = []
    if bulkResumes:
        bulk_candidates = await _prepare_bulk_resume_candidates(job=item, bulk_resumes=bulkResumes)

    db.add(item)
    await db.flush()
    await replace_assignments(db, job_id, team)
    for candidate, _ in bulk_candidates:
        db.add(candidate)

    await queue_notices(db, item)
    if bulk_candidates:
        from app.core.queue import enqueue_job
        for candidate, ai_payload in bulk_candidates:
            await enqueue_job("process_candidate_application", candidate.id, ai_payload, db=db)
    await db.commit()
    background.add_task(deliver_after_save, db.bind, job_id)
    await db.refresh(item)

    return _to_response_item(item, (await assignment_map(db, [item.id])).get(item.id, []))


async def _admin_job(db, job_id):
    item = await db.get(JobPostingModel, job_id)
    if item is None:
        raise HTTPException(404, "Job not found")
    return item


async def _coding_questions_response(db, item):
    bank = item.question_bank or {}
    return {
        "jobId": item.id,
        "questions": item.coding_questions or [],
        "alternatives": bank.get("alternatives", []),
        "version": bank.get("version"),
        "hasCoding": "coding" in questions.required_sets(item),
        "missing": questions.missing_sets(item),
        "locked": await questions.locked(db, item),
    }


@router.get("/{job_id}/coding-questions", dependencies=[Depends(require_hr)])
async def get_job_coding_questions(job_id: str, db: AsyncSession = Depends(get_db_session)):
    return await _coding_questions_response(db, await _admin_job(db, job_id))


@router.post("/{job_id}/questions/prepare", dependencies=[Depends(require_hr)])
async def prepare_job_questions(job_id: str, db: AsyncSession = Depends(get_db_session)):
    """Admin backfill for older jobs. Never replace a set already in use."""
    item = await _admin_job(db, job_id)
    version = (item.question_bank or {}).get("version")
    await db.commit()
    batches = await _generate_sets(item, questions.missing_sets(item))
    if batches:
        await questions.serialize_change(db, item)
        questions.check_version(item, version)
        _save_sets(item, batches)
        await db.commit()
    return await _coding_questions_response(db, item)


async def _ensure_editable(db, item):
    if "coding" not in questions.required_sets(item):
        raise HTTPException(409, "Enable coding for this role first.")
    if await questions.locked(db, item):
        raise HTTPException(409, "Questions are locked because a candidate has started.")


@router.post("/{job_id}/coding-questions/regenerate", dependencies=[Depends(require_hr)])
async def regenerate_job_coding_questions(job_id: str, db: AsyncSession = Depends(get_db_session)):
    item = await _admin_job(db, job_id)
    await _ensure_editable(db, item)
    version = (item.question_bank or {}).get("version")
    previous = [*(item.coding_questions or []), *(item.question_bank or {}).get("alternatives", [])]
    await db.commit()
    generated = (await _generate_sets(item, ["coding"], exclude=previous))["coding"]
    await questions.serialize_change(db, item)
    await _ensure_editable(db, item)
    questions.check_version(item, version)
    # Generated IDs restart at coding-01. Give alternatives distinct IDs so
    # the admin can combine saved and regenerated problems in one selection.
    alternatives = [{**q, "id": "coding-" + uuid4().hex} for q in generated]
    questions.save_bank(item, alternatives=alternatives)
    await db.commit()
    return await _coding_questions_response(db, item)


class QuestionSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str | None
    ids: list[str] = Field(min_length=1, max_length=3)


@router.put("/{job_id}/coding-questions", dependencies=[Depends(require_hr)])
async def select_job_coding_questions(job_id: str, body: QuestionSelection, db: AsyncSession = Depends(get_db_session)):
    item = await _admin_job(db, job_id)
    await questions.serialize_change(db, item)
    await _ensure_editable(db, item)
    questions.check_version(item, body.version)
    pool = [*(item.coding_questions or []), *(item.question_bank or {}).get("alternatives", [])]
    by_id = {q["id"]: q for q in pool}
    if len(set(body.ids)) != len(body.ids) or any(key not in by_id for key in body.ids):
        raise HTTPException(422, "Select distinct questions from this job.")
    selected = [by_id[key] for key in body.ids]
    if len({q["prompt"].strip().casefold() for q in selected}) != len(selected):
        raise HTTPException(422, "Select different problems.")
    item.coding_questions = selected
    questions.save_bank(item, alternatives=[q for q in pool if q["id"] not in body.ids])
    await db.commit()
    return await _coding_questions_response(db, item)


@router.put("/{job_id}", response_model=dict, dependencies=[Depends(require_hr)])
async def update_job(
    background: BackgroundTasks,
    job_id: str,
    assignments: str | None = Form(None),
    title: str = Form(..., max_length=255, pattern=r"\S"),
    department: str = Form("Engineering", max_length=128),
    location: str = Form("Remote", max_length=255),
    workType: str = Form("Full-time", max_length=64),
    experienceMin: int | None = Form(default=None, le=2147483647),
    experienceMax: int | None = Form(default=None, le=2147483647),
    salaryCurrency: str | None = Form(default=None, max_length=16, pattern=r"^[a-zA-Z]*$"),
    salaryMin: int | None = Form(default=None, le=2147483647),
    salaryMax: int | None = Form(default=None, le=2147483647),
    applicationDeadline: str | None = Form(default=None),
    requiredAts: int = Form(...),
    isActive: bool | None = Form(default=None),
    interviewRounds: str = Form("[]"),
    assessmentPlan: str | None = Form(None),
    jdFile: UploadFile | None = File(default=None),
    bulkResumes: list[UploadFile] | None = File(default=None),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    item = await db.scalar(select(JobPostingModel).where(JobPostingModel.id == job_id))
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    if requiredAts < 0 or requiredAts > 100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="requiredAts must be between 0 and 100")
    if experienceMin is not None and experienceMin < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="experienceMin must be 0 or greater")
    if experienceMax is not None and experienceMax < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="experienceMax must be 0 or greater")
    if experienceMin is not None and experienceMax is not None and experienceMin > experienceMax:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="experienceMin must be less than or equal to experienceMax")
    if salaryMin is not None and salaryMin < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="salaryMin must be 0 or greater")
    if salaryMax is not None and salaryMax < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="salaryMax must be 0 or greater")
    if salaryMin is not None and salaryMax is not None and salaryMin > salaryMax:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="salaryMin must be less than or equal to salaryMax")

    team = parse_assignments(assignments) if assignments is not None else None
    original_plan = item.assessment_plan or DEFAULT_ASSESSMENT_PLAN
    new_plan = _parse_assessment_plan(assessmentPlan) if assessmentPlan is not None else original_plan
    current_rounds = _to_response_item(item)["interviewRounds"]
    rounds = _parse_rounds(interviewRounds) or current_rounds
    if rounds == questions.planned_rounds(original_plan):
        rounds = questions.planned_rounds(new_plan)
    plan_changed = original_plan != new_plan or rounds != current_rounds
    is_locked = await questions.locked(db, item)
    if is_locked and plan_changed:
        raise HTTPException(409, "Cannot change assessment rounds after a candidate starts.")

    await db.commit()
    jd_text = item.jd_text
    if jdFile is not None and jdFile.filename:
        if not jdFile.filename.lower().endswith(".pdf"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JD must be a PDF")
        normalized_name = normalize_filename(jdFile.filename)
        jd_path = f"jobs/{job_id}/{uuid4().hex}-{normalized_name}"
        jd_bytes = await document(jdFile)
        jd_text = await asyncio.to_thread(extract_text_from_uploaded_document,
            content=jd_bytes,
            filename=normalized_name,
            content_type=jdFile.content_type,
        )
        jd_text = _require_extracted_text(jd_text, "job description")

    # Generate against a proposed snapshot. A candidate can start on the active
    # version while the provider is busy, so recheck the lock before publishing.
    rebuild = not is_locked and jd_text != item.jd_text
    if rebuild or plan_changed:
        version = (item.question_bank or {}).get("version")
        proposal = JobPostingModel(
            id=job_id, title=title.strip(), jd_text=jd_text, assessment_plan=new_plan,
            interview_rounds=rounds, question_bank={} if rebuild else item.question_bank,
            coding_questions=None if rebuild else item.coding_questions,
        )
        batches = await _generate_sets(proposal, questions.missing_sets(proposal))

    # Keep uploads and resume extraction out of the publication transaction.
    if jdFile is not None and jdFile.filename:
        jd_file_url = await asyncio.to_thread(_try_upload_bytes,
            bucket=get_settings().supabase_jd_bucket,
            destination_path=jd_path,
            content=jd_bytes,
            content_type=jdFile.content_type,
        )
    bulk_candidates = []
    if bulkResumes:
        if not (jd_text or "").strip():
            raise HTTPException(409, "Upload a text-based job description before screening candidates.")
        proposed_job = JobPostingModel(id=job_id, title=title.strip(), jd_text=jd_text, required_ats=requiredAts)
        bulk_candidates = await _prepare_bulk_resume_candidates(job=proposed_job, bulk_resumes=bulkResumes)

    snapshot = {c.name: getattr(item, c.name) for c in item.__table__.columns}
    item = await db.scalar(select(JobPostingModel).where(JobPostingModel.id == job_id)
                           .with_for_update().execution_options(populate_existing=True))
    if not item or any(getattr(item, field) != old for field, old in snapshot.items()):
        raise HTTPException(409, "This job changed while you were editing. Reload and try again.")
    if rebuild or plan_changed:
        questions.check_version(item, version)
        if await questions.locked(db, item):
            raise HTTPException(409, "A candidate started during this edit. Reload the job before saving.")
        if rebuild:
            item.question_bank = {}
            item.coding_questions = None
        _save_sets(item, batches)
        item.interview_rounds = rounds
        item.assessment_plan = new_plan

    if jdFile is not None and jdFile.filename:
        item.jd_file_name = normalized_name
        item.jd_file_url = jd_file_url
        item.jd_text = jd_text

    closing_job = item.is_active and isActive is False
    if isActive is not None:
        item.is_active = isActive
    if team is not None:
        await replace_assignments(db, job_id, team)
    item.title = title.strip()
    item.department = department.strip() or None
    item.location = location.strip() or None
    item.work_type = workType.strip() or None
    item.experience_min = experienceMin
    item.experience_max = experienceMax
    item.salary_currency = salaryCurrency.strip().upper() if salaryCurrency else None
    item.salary_min = salaryMin
    item.salary_max = salaryMax
    item.application_deadline = deadline(applicationDeadline)
    item.required_ats = requiredAts

    for candidate, _ in bulk_candidates:
        db.add(candidate)

    archived_candidate_ids: list[str] = []
    if closing_job:
        await db.flush()
        archived_candidate_ids = await _archive_job_candidates(db, job_id)

    await queue_notices(db, item)
    if bulk_candidates:
        from app.core.queue import enqueue_job
        for candidate, ai_payload in bulk_candidates:
            await enqueue_job("process_candidate_application", candidate.id, ai_payload, db=db)
    await db.commit()
    background.add_task(deliver_after_save, db.bind, job_id)
    await db.refresh(item)

    response = _to_response_item(item, (await assignment_map(db, [item.id])).get(item.id, []))
    if closing_job:
        response["archivedCandidateIds"] = archived_candidate_ids
    return response


@router.delete("/{job_id}", response_model=dict, dependencies=[Depends(require_hr)])
async def delete_job(job_id: str, db: AsyncSession = Depends(get_db_session)) -> dict:
    item = await db.scalar(select(JobPostingModel).where(JobPostingModel.id == job_id).with_for_update())

    archived_candidate_ids = await _archive_job_candidates(db, job_id)
    await remove_assignments(db, job_id)
    await db.execute(delete(RecruiterNoticeModel).where(RecruiterNoticeModel.job_id == job_id))
    await db.delete(item)
    await db.commit()
    return {
        "deleted": True,
        "jobId": job_id,
        "archivedCandidateIds": archived_candidate_ids,
    }


@router.get("/public/{apply_slug}", response_model=JobPostingPublicResponse)
async def get_public_job(apply_slug: str, db: AsyncSession = Depends(get_db_session)) -> JobPostingPublicResponse:
    item = await db.scalar(
        select(JobPostingModel).options(load_only(JobPostingModel.id, JobPostingModel.title,
            JobPostingModel.location, JobPostingModel.work_type, JobPostingModel.jd_file_name,
            JobPostingModel.jd_file_url, JobPostingModel.apply_slug)).where(JobPostingModel.apply_slug == apply_slug, JobPostingModel.is_active.is_(True))
    )
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    return JobPostingPublicResponse(
        id=item.id,
        title=item.title,
        location=item.location,
        workType=item.work_type,
        jdFileName=item.jd_file_name,
        jdFileUrl=item.jd_file_url,
        applySlug=item.apply_slug,
    )


@router.post("/public/{apply_slug}/resume-upload")
async def prepare_resume_upload(apply_slug: str, spec: resume_upload.UploadSpec,
                                request_key: str = Header(..., alias="Idempotency-Key", min_length=8, max_length=128),
                                db: AsyncSession = Depends(get_db_session)):
    job = await db.scalar(select(JobPostingModel).options(load_only(
        JobPostingModel.id, JobPostingModel.application_deadline)).where(
            JobPostingModel.apply_slug == apply_slug, JobPostingModel.is_active.is_(True)))
    if not job:
        raise HTTPException(404, "Job not found")
    check_deadline(job)
    await db.commit()
    return await resume_upload.sign(job.id, request_key, spec)


@router.post("/public/{apply_slug}/apply", response_model=dict)
async def submit_job_application(
    apply_slug: str,
    fullName: str = Form(..., min_length=1, max_length=255),
    email: EmailStr = Form(...),
    request_key: str | None = Header(None, alias="Idempotency-Key", max_length=128),
    gender: CandidateGender | None = Form(None),
    dateOfBirth: str | None = Form(None, max_length=10),
    phone: str = Form(""),
    location: str = Form(""),
    totalExperience: str = Form(""),
    currentCompany: str = Form(""),
    linkedinUrl: str = Form(""),
    portfolioUrl: str = Form(""),
    education: str = Form(""),
    professionalSummary: str = Form(""),
    resume: UploadFile | None = File(None),
    resumeTicket: str | None = Form(None, max_length=2048),
    prefer: str = Header(""),
    profilePhoto: UploadFile | None = File(default=None),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    job = await db.scalar(
        select(JobPostingModel).where(JobPostingModel.apply_slug == apply_slug, JobPostingModel.is_active.is_(True))
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    check_deadline(job)
    if not fullName.strip() or len(phone)>64 or len(location)>255 or len(currentCompany)>255 or len(totalExperience)>255:
        raise HTTPException(422, "Check the name, phone, location and work history.")
    if max(map(len, (professionalSummary, education))) > 12000:
        raise HTTPException(422, "Summary or education is too long.")
    if profilePhoto is not None and profilePhoto.filename:
        raise HTTPException(422, "Profile uploads are disabled. Your application uses a portal avatar.")
    if dateOfBirth:
        try:
            if not date(1900,1,1) <= date.fromisoformat(dateOfBirth) < date.today():
                raise ValueError()
        except ValueError:
            raise HTTPException(422, "Enter a valid date of birth.")
    try:
        linkedinUrl = _normalize_application_url(linkedinUrl)
        portfolioUrl = _normalize_application_url(portfolioUrl)
    except ValueError:
        raise HTTPException(422, "Enter a valid HTTP or HTTPS profile link.")
    job_description = (job.jd_text or "").strip()
    if not job_description:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job has no readable job description. Ask HR to upload a text-based job description.",
        )
    await db.commit()
    deferred = prefer == "respond-async" or bool(resumeTicket)
    if resumeTicket:
        if resume:
            raise HTTPException(422, "Choose one resume upload method.")
        candidate_id, resume_url, claims = resume_upload.resolve(job.id, request_key, resumeTicket)
        digest = claims["sha256"]
    else:
        if not resume or not resume.filename or not resume.filename.lower().endswith(".pdf"):
            raise HTTPException(422, "A PDF resume is required.")
        candidate_id = f"cand-{uuid4().hex[:12]}"
        resume_name = normalize_filename(resume.filename)
        resume_bytes = await document(resume)
        digest = hashlib.sha256(resume_bytes).hexdigest()

    if request_key:
        fingerprint = hashlib.sha256(json.dumps([email, fullName, phone, location, gender, dateOfBirth,
            currentCompany, linkedinUrl, portfolioUrl, totalExperience, education, professionalSummary,
            digest]).encode()).hexdigest()
        key = resume_upload.identity(job.id, request_key)
        existing = await db.get(WorkItem, key)
        if existing:
            if existing.payload["hash"] != fingerprint:
                raise HTTPException(409, "Application has changed. Please submit it as a new request.")
            return dict(submitted=True, candidateId=existing.payload["id"], message="Already submitted.")
        if not resumeTicket:
            candidate_id = "cand-" + hashlib.sha256((key + fingerprint).encode()).hexdigest()[:24]
        await db.commit()

    resume_text = ""
    if resumeTicket:
        await resume_upload.verify(resume_url, claims["size"])
    else:
        filename = "document.pdf" if request_key else resume_name
        resume_path = f"applications/{job.id}/{candidate_id}/resume-{filename}"
        async with _document_slots:
            if not deferred:
                resume_text = _require_extracted_text(await asyncio.to_thread(
                    extract_text_from_uploaded_document, content=resume_bytes,
                    filename=resume_name, content_type=resume.content_type), "resume")
            resume_url = await asyncio.to_thread(
                _try_upload_bytes, bucket=get_settings().supabase_application_bucket,
                destination_path=resume_path, content=resume_bytes, content_type="application/pdf")
        del resume_bytes

    parsed_education = _parse_education_entries(education)

    ai_payload = CandidateApplicationPayload(
        job_title=job.title,
        required_ats=job.required_ats,
        jd_text=job_description,
        candidate_name=fullName.strip(),
        email=email.strip().lower(),
        phone=phone.strip(),
        location=location.strip(),
        total_experience=totalExperience.strip(),
        current_company=currentCompany.strip(),
        linkedin_url=linkedinUrl.strip(),
        portfolio_url=portfolioUrl.strip(),
        education="\n".join(parsed_education),
        professional_summary=professionalSummary.strip(),
        resume_text=resume_text,
    )
    
    profile_url = None
    candidate = CandidateModel(
        id=candidate_id,
        job_id=job.id,
        applied_at=datetime.now(timezone.utc),
        stage_entered_at=datetime.now(timezone.utc),
        pipeline_stage="Applied",
        candidate_name=fullName.strip(),
        job_role=job.title,
        gender=gender,
        date_of_birth=dateOfBirth,
        ats_score=0,
        extracted_skills=[],
        certifications=[],
        achievements=[],
        experience=totalExperience.strip() or "Not specified",
        suitability=0,
        status="processing",
        email=email.strip().lower(),
        phone=phone.strip() or None,
        location=location.strip() or None,
        education=parsed_education or None,
        languages=["English"],
        professional_summary=professionalSummary.strip() or None,
        projects=None,
        zoom_link=None,
        linkedin_url=linkedinUrl.strip() or None,
        github_url=None,
        portfolio_url=portfolioUrl.strip() or None,
        current_company=currentCompany.strip() or None,
        profile_photo_url=profile_url,
        resume_file_url=resume_url,
    )

    # FOR SHARE permits other applicants while serializing against role edits and closure.
    # SQLite ignores FOR SHARE. Take its writer reservation before the final recheck.
    if db.get_bind().dialect.name == "sqlite":
        await db.execute(update(WorkItem).where(WorkItem.key == "").values(due=None))
    await db.refresh(job, attribute_names=["is_active", "application_deadline"], with_for_update={"read": True})
    check_deadline(job)
    if not job.is_active:
        raise HTTPException(409, "This role has closed.")
    if request_key:
        receipt = await db.get(WorkItem, key)
        if receipt:
            if receipt.payload["hash"] != fingerprint:
                raise HTTPException(409, "Application details changed.")
            return dict(submitted=True, candidateId=receipt.payload["id"], message="Already submitted.")
        db.add(WorkItem(key=key, kind="receipt", payload={"hash": fingerprint, "id": candidate_id}))
    db.add(candidate)
    from app.core.queue import enqueue_job
    payload = ai_payload.model_dump()
    if deferred:
        payload["resume_source"] = {"job": job.id, "url": resume_url, "sha256": digest}
    await enqueue_job("process_candidate_application", candidate_id, payload, db=db)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if request_key:
            previous = await db.get(WorkItem, key)
            if previous and previous.payload["hash"] == fingerprint:
                return dict(submitted=True, candidateId=previous.payload["id"], message="Already submitted.")
        raise HTTPException(409, "Application already received. Retry to confirm.") from exc

    return {"submitted": True, "candidateId": candidate_id, "message": "Application submitted. Processing in background..."}
