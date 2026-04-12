import json
import re
import zipfile
from io import BytesIO
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter
from fastapi import Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models.recruitment import JobPostingModel
from app.db.models.recruitment import CandidateModel
from app.db.session import get_db_session
from app.schemas.recruitment import (
    JobPostingBulkUpsertRequest,
    JobPostingListResponse,
    JobPostingPublicResponse,
)
from app.services.ai_orchestration import (
    CandidateApplicationPayload,
    extract_text_from_uploaded_document,
    run_candidate_application_ai,
)
from app.services.storage import normalize_filename, upload_bytes


def _to_response_item(item: JobPostingModel) -> dict:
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
    }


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
    except RuntimeError:
        # Keep core job/application workflow running even when storage is not configured.
        return None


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


async def _expand_bulk_resume_files(files: list[UploadFile]) -> list[tuple[str, bytes, str | None]]:
    documents: list[tuple[str, bytes, str | None]] = []
    allowed_extensions = {".pdf", ".txt"}

    for upload in files:
        if not upload.filename:
            continue

        file_name = upload.filename.strip()
        if file_name.lower().endswith(".zip"):
            archive_bytes = await upload.read()
            try:
                with zipfile.ZipFile(BytesIO(archive_bytes)) as archive:
                    for member in archive.infolist():
                        if member.is_dir():
                            continue
                        member_name = Path(member.filename).name
                        if not member_name or Path(member_name).suffix.lower() not in allowed_extensions:
                            continue
                        documents.append((member_name, archive.read(member), None))
            except zipfile.BadZipFile as exc:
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

        documents.append((file_name, await upload.read(), upload.content_type))

    return documents


def _build_bulk_candidate_record(
    *,
    job: JobPostingModel,
    file_name: str,
    content: bytes,
    content_type: str | None,
) -> tuple[CandidateModel, dict]:
    candidate_id = f"cand-{uuid4().hex[:12]}"
    resume_name = normalize_filename(file_name)
    resume_path = f"applications/{job.id}/{candidate_id}/resume-{resume_name}"

    resume_url = _try_upload_bytes(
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
        jd_text=(job.jd_text or "").strip() or f"Role: {job.title}",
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
        candidate_name=candidate_name,
        job_role=job.title,
        ats_score=0,
        extracted_skills=[],
        certifications=[],
        achievements=[],
        experience="Not specified",
        suitability=0,
        status="pending",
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
    prepared: list[tuple[CandidateModel, dict]] = []
    for file_name, content, content_type in documents:
        prepared.append(
            _build_bulk_candidate_record(
                job=job,
                file_name=file_name,
                content=content,
                content_type=content_type,
            )
        )
    return prepared

router = APIRouter(prefix="/jobs", tags=["jobs"])


@router.get("/health")
async def jobs_health() -> dict[str, str]:
    return {"module": "jobs", "status": "ok"}


@router.get("", response_model=JobPostingListResponse)
async def get_jobs(db: AsyncSession = Depends(get_db_session)) -> JobPostingListResponse:
    result = await db.execute(select(JobPostingModel).order_by(JobPostingModel.id.asc()))
    items = result.scalars().all()
    return JobPostingListResponse(items=[_to_response_item(item) for item in items])


@router.post("", response_model=dict)
async def create_job(
    title: str = Form(...),
    department: str = Form("Engineering"),
    location: str = Form("Remote"),
    workType: str = Form("Full-time"),
    experienceMin: int | None = Form(default=None),
    experienceMax: int | None = Form(default=None),
    salaryCurrency: str | None = Form(default=None),
    salaryMin: int | None = Form(default=None),
    salaryMax: int | None = Form(default=None),
    applicationDeadline: str | None = Form(default=None),
    requiredAts: int = Form(...),
    interviewRounds: str = Form("[]"),
    jdFile: UploadFile = File(...),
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

    if not jdFile.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JD file is required")

    file_name = jdFile.filename
    if not file_name.lower().endswith(".pdf"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JD must be a PDF")

    job_id = f"job-{uuid4().hex[:10]}"
    apply_slug = f"{_slugify(title)}-{uuid4().hex[:8]}"
    normalized_name = normalize_filename(file_name)
    jd_path = f"jobs/{job_id}/{normalized_name}"

    jd_bytes = await jdFile.read()
    jd_file_url = _try_upload_bytes(
        bucket=get_settings().supabase_jd_bucket,
        destination_path=jd_path,
        content=jd_bytes,
        content_type=jdFile.content_type,
    )
    jd_text = extract_text_from_uploaded_document(
        content=jd_bytes,
        filename=normalized_name,
        content_type=jdFile.content_type,
    )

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
        application_deadline=applicationDeadline.strip() if applicationDeadline else None,
        required_ats=requiredAts,
        jd_file_name=normalized_name,
        jd_file_url=jd_file_url,
        jd_text=jd_text or None,
        apply_slug=apply_slug,
        is_active=True,
        interview_rounds=json.loads(interviewRounds or "[]"),
    )

    bulk_candidates: list[tuple[CandidateModel, dict]] = []
    if bulkResumes:
        bulk_candidates = await _prepare_bulk_resume_candidates(job=item, bulk_resumes=bulkResumes)

    db.add(item)
    for candidate, _ in bulk_candidates:
        db.add(candidate)

    await db.commit()
    await db.refresh(item)

    if bulk_candidates:
        from app.core.queue import enqueue_job

        for candidate, ai_payload in bulk_candidates:
            await enqueue_job("process_candidate_application", candidate.id, ai_payload)

    return _to_response_item(item)


@router.put("/{job_id}", response_model=dict)
async def update_job(
    job_id: str,
    title: str = Form(...),
    department: str = Form("Engineering"),
    location: str = Form("Remote"),
    workType: str = Form("Full-time"),
    experienceMin: int | None = Form(default=None),
    experienceMax: int | None = Form(default=None),
    salaryCurrency: str | None = Form(default=None),
    salaryMin: int | None = Form(default=None),
    salaryMax: int | None = Form(default=None),
    applicationDeadline: str | None = Form(default=None),
    requiredAts: int = Form(...),
    interviewRounds: str = Form("[]"),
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

    item.title = title.strip()
    item.department = department.strip() or None
    item.location = location.strip() or None
    item.work_type = workType.strip() or None
    item.experience_min = experienceMin
    item.experience_max = experienceMax
    item.salary_currency = salaryCurrency.strip().upper() if salaryCurrency else None
    item.salary_min = salaryMin
    item.salary_max = salaryMax
    item.application_deadline = applicationDeadline.strip() if applicationDeadline else None
    item.required_ats = requiredAts
    item.interview_rounds = json.loads(interviewRounds or "[]")

    bulk_candidates: list[tuple[CandidateModel, dict]] = []

    if jdFile is not None and jdFile.filename:
        if not jdFile.filename.lower().endswith(".pdf"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JD must be a PDF")
        normalized_name = normalize_filename(jdFile.filename)
        jd_path = f"jobs/{job_id}/{normalized_name}"
        jd_bytes = await jdFile.read()
        jd_file_url = _try_upload_bytes(
            bucket=get_settings().supabase_jd_bucket,
            destination_path=jd_path,
            content=jd_bytes,
            content_type=jdFile.content_type,
        )
        jd_text = extract_text_from_uploaded_document(
            content=jd_bytes,
            filename=normalized_name,
            content_type=jdFile.content_type,
        )
        item.jd_file_name = normalized_name
        item.jd_file_url = jd_file_url
        item.jd_text = jd_text or None

    if bulkResumes:
        bulk_candidates = await _prepare_bulk_resume_candidates(job=item, bulk_resumes=bulkResumes)

    for candidate, _ in bulk_candidates:
        db.add(candidate)

    await db.commit()
    await db.refresh(item)

    if bulk_candidates:
        from app.core.queue import enqueue_job

        for candidate, ai_payload in bulk_candidates:
            await enqueue_job("process_candidate_application", candidate.id, ai_payload)

    return _to_response_item(item)


@router.delete("/{job_id}", response_model=dict)
async def delete_job(job_id: str, db: AsyncSession = Depends(get_db_session)) -> dict:
    item = await db.scalar(select(JobPostingModel).where(JobPostingModel.id == job_id))
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    await db.delete(item)
    await db.commit()
    return {"deleted": True, "jobId": job_id}


@router.get("/public/{apply_slug}", response_model=JobPostingPublicResponse)
async def get_public_job(apply_slug: str, db: AsyncSession = Depends(get_db_session)) -> JobPostingPublicResponse:
    item = await db.scalar(
        select(JobPostingModel).where(JobPostingModel.apply_slug == apply_slug, JobPostingModel.is_active.is_(True))
    )
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    return JobPostingPublicResponse(
        id=item.id,
        title=item.title,
        jdFileName=item.jd_file_name,
        jdFileUrl=item.jd_file_url,
        applySlug=item.apply_slug,
    )


@router.post("/public/{apply_slug}/apply", response_model=dict)
async def submit_job_application(
    apply_slug: str,
    fullName: str = Form(...),
    email: str = Form(...),
    phone: str = Form(""),
    location: str = Form(""),
    totalExperience: str = Form(""),
    currentCompany: str = Form(""),
    linkedinUrl: str = Form(""),
    portfolioUrl: str = Form(""),
    education: str = Form(""),
    professionalSummary: str = Form(""),
    resume: UploadFile = File(...),
    profilePhoto: UploadFile | None = File(default=None),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    job = await db.scalar(
        select(JobPostingModel).where(JobPostingModel.apply_slug == apply_slug, JobPostingModel.is_active.is_(True))
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    if not resume.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Resume file is required")

    candidate_id = f"cand-{uuid4().hex[:12]}"
    resume_name = normalize_filename(resume.filename)
    resume_path = f"applications/{job.id}/{candidate_id}/resume-{resume_name}"

    resume_bytes = await resume.read()
    resume_url = _try_upload_bytes(
        bucket=get_settings().supabase_application_bucket,
        destination_path=resume_path,
        content=resume_bytes,
        content_type=resume.content_type,
    )

    resume_text = extract_text_from_uploaded_document(
        content=resume_bytes,
        filename=resume_name,
        content_type=resume.content_type,
    )

    parsed_education = [item.strip() for item in education.split(",") if item.strip()]

    ai_payload = CandidateApplicationPayload(
        job_title=job.title,
        required_ats=job.required_ats,
        jd_text=(job.jd_text or "").strip() or f"Role: {job.title}",
        candidate_name=fullName.strip(),
        email=email.strip().lower(),
        phone=phone.strip(),
        location=location.strip(),
        total_experience=totalExperience.strip(),
        current_company=currentCompany.strip(),
        linkedin_url=linkedinUrl.strip(),
        portfolio_url=portfolioUrl.strip(),
        education=education.strip(),
        professional_summary=professionalSummary.strip(),
        resume_text=resume_text,
    )
    
    profile_url: str | None = None
    if profilePhoto is not None and profilePhoto.filename:
        profile_name = normalize_filename(profilePhoto.filename)
        profile_path = f"applications/{job.id}/{candidate_id}/profile-{profile_name}"
        profile_url = _try_upload_bytes(
            bucket=get_settings().supabase_application_bucket,
            destination_path=profile_path,
            content=await profilePhoto.read(),
            content_type=profilePhoto.content_type,
        )

    candidate = CandidateModel(
        id=candidate_id,
        candidate_name=fullName.strip(),
        job_role=job.title,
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

    db.add(candidate)
    await db.commit()

    from app.core.queue import enqueue_job
    await enqueue_job("process_candidate_application", candidate_id, ai_payload.model_dump())

    return {"submitted": True, "candidateId": candidate_id, "message": "Application submitted. Processing in background..."}


@router.put("", response_model=JobPostingListResponse)
async def put_jobs(
    payload: JobPostingBulkUpsertRequest,
    db: AsyncSession = Depends(get_db_session),
) -> JobPostingListResponse:
    await db.execute(delete(JobPostingModel))

    db.add_all(
        JobPostingModel(
            id=item.id,
            title=item.title,
            department=item.department,
            location=item.location,
            work_type=item.workType,
            experience_min=item.experienceMin,
            experience_max=item.experienceMax,
            salary_currency=item.salaryCurrency,
            salary_min=item.salaryMin,
            salary_max=item.salaryMax,
            application_deadline=item.applicationDeadline,
            required_ats=item.requiredAts,
            jd_file_name=item.jdFileName,
            jd_file_url=item.jdFileUrl,
            apply_slug=item.applySlug or f"{_slugify(item.title)}-{item.id[-6:]}",
            is_active=item.isActive,
            interview_rounds=item.interviewRounds,
        )
        for item in payload.items
    )

    await db.commit()

    result = await db.execute(select(JobPostingModel).order_by(JobPostingModel.id.asc()))
    items = result.scalars().all()
    return JobPostingListResponse(items=[_to_response_item(item) for item in items])
