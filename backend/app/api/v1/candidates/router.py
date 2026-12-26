import asyncio
import json
import secrets
import time
from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse
from datetime import datetime, timezone
from fastapi import Depends, HTTPException
from sqlalchemy.orm import defer
from sqlalchemy import text, tuple_, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.api.dependencies import (
    AuthenticatedPrincipal, current_identity, decode_access_token, get_current_principal, require_hr,
)
from app.db.models.recruitment import (
    CandidateChange,
    ApplicationDecisionNoticeModel,
    CandidateModel,
    CandidateScreeningAssessmentModel,
    InterviewMeetingModel,
    InterviewLoopModel,
    InterviewReservationModel,
    JobPostingModel,
    RecruiterQuestionSetModel,
    RoundScoreModel,
)
from app.db.session import get_db_session
from app.db.models.recruitment import RecruiterDecisionModel
from app.schemas.recruitment import (
    CandidateAuthorizationRequest,
    CandidateAuthorizationResponse,
    CandidateBulkUpsertRequest,
    CandidateListResponse,
    CandidateStageResult,
    CandidateStageUpdate,
)
from app.services.application_decisions import cancel_pending_decision, queue_decisions
from app.services.candidate_events import subscribe
from app.services.mail_outbox import deliver, hire_mail_key, queue_hire_mail, queue_mail
from app.db.models.recruitment import CandidateSetupModel
from app.services.mail_templates import portal_link
from app.services.recruiter_notifications import digest


async def ensure_no_bookings(db, candidate_ids):
    if not candidate_ids:
        return
    loops = await db.scalars(select(InterviewLoopModel).where(
        InterviewLoopModel.candidate_id.in_(candidate_ids)).with_for_update())
    for loop in loops:
        if loop.booked or any(slot.get("operation") or slot.get("pendingZoom") or slot.get("pendingCancellations") for slot in loop.sessions):
            raise HTTPException(409, "Resolve the booked or pending interview before removing this record.")
    live = await db.scalar(select(InterviewMeetingModel.id).where(
        InterviewMeetingModel.candidate_id.in_(candidate_ids),
        InterviewMeetingModel.meeting_status.in_(["scheduled","live"]),
        InterviewMeetingModel.end_at > datetime.now(timezone.utc)))
    if live:
        raise HTTPException(409, "Finish or cancel the scheduled interview first.")


async def _delete_candidate_dependents(db: AsyncSession, candidate_ids: list[str]) -> None:
    if not candidate_ids:
        return
    await ensure_no_bookings(db, candidate_ids)
    from app.db.models.recruitment import WorkItem
    work_keys = [key for cid in candidate_ids for key in ("application:" + cid, hire_mail_key(cid))]
    await db.execute(delete(WorkItem).where(WorkItem.key.in_(work_keys)))
    for model in (
        InterviewReservationModel,
        InterviewLoopModel,
        RecruiterDecisionModel,
        RecruiterQuestionSetModel,
        CandidateScreeningAssessmentModel,
    ):
        await db.execute(delete(model).where(model.candidate_id.in_(candidate_ids)))
    await db.execute(delete(RoundScoreModel).where(RoundScoreModel.candidate_id.in_(candidate_ids)))
    await db.execute(delete(InterviewMeetingModel).where(InterviewMeetingModel.candidate_id.in_(candidate_ids)))


def _to_response_item(item: CandidateModel, compact=False) -> dict:
    def timestamp(field):
        value = getattr(item, field, None)
        if value is None:
            return None
        return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()
    badges: list[str] = []
    seen_badges: set[str] = set()
    for badge in (item.extracted_skills or []) + (item.certifications or []):
        if not isinstance(badge, str) or not badge.strip():
            continue
        normalized = badge.strip().casefold()
        if normalized not in seen_badges:
            badges.append(badge.strip())
            seen_badges.add(normalized)

    return {
        "id": item.id,
        "revision": getattr(item, "revision", None) or 1,
        "jobId": getattr(item, "job_id", None),
        "candidateName": item.candidate_name,
        "jobRole": item.job_role,
        "atsScore": item.ats_score,
        "badges": badges,
        "extractedSkills": item.extracted_skills,
        "certifications": item.certifications,
        "achievements": [] if compact else item.achievements,
        "experience": item.experience,
        "suitability": item.suitability,
        "status": item.status,
        "pipelineStage": item.pipeline_stage,
        "appliedAt": timestamp("applied_at"),
        "stageEnteredAt": timestamp("stage_entered_at"),
        "gender": item.gender,
        "authorizationStatus": item.authorization_status,
        "email": item.email,
        "phone": None if compact else item.phone,
        "location": item.location,
        "education": item.education,
        "languages": None if compact else item.languages,
        "professionalSummary": item.professional_summary,
        "projects": None if compact else item.projects,
        "zoomLink": None if compact else item.zoom_link,
        "linkedinUrl": None if compact else item.linkedin_url,
        "githubUrl": None if compact else item.github_url,
        "portfolioUrl": None if compact else item.portfolio_url,
        "currentCompany": None if compact else item.current_company,
        "profilePhotoUrl": None,
        "resumeFileUrl": f"/api/v1/candidates/{item.id}/resume" if item.resume_file_url else None,
    }

router = APIRouter(prefix="/candidates", tags=["candidates"])


@router.get("/health")
async def candidates_health() -> dict[str, str]:
    return {"module": "candidates", "status": "ok"}


def _compact(stmt):
    return stmt.options(*(defer(getattr(CandidateModel, field)) for field in (
        "password_hash", "phone", "achievements", "languages", "projects", "zoom_link",
        "linkedin_url", "github_url", "portfolio_url", "current_company")))


_CURSOR = r"^\d{1,18}:\d{1,18}$"


@router.get("/changes", dependencies=[Depends(require_hr)])
async def changes(cursor: str | None = Query(None, pattern=_CURSOR),
                  db: AsyncSession = Depends(get_db_session)):
    return await _changes(cursor, db)


async def _changes(cursor, db, *, recent=False):
    # A sequence by itself can skip a transaction that commits out of order.
    # Only advance past transactions older than the oldest open PostgreSQL snapshot.
    pg = db.get_bind().dialect.name == "postgresql"
    high = await db.scalar(text("SELECT txid_snapshot_xmin(txid_current_snapshot())")) if pg and not recent else 0
    C = CandidateChange
    if cursor is None:
        last = 0 if pg else await db.scalar(select(func.max(C.seq))) or 0
        return {"cursor": f"{high}:{last}", "items": [], "deleted": [], "more": False}
    tx, seq = map(int, cursor.split(":"))
    stmt = select(C.tx, C.seq, C.candidate_id)
    if pg:
        stmt = stmt.where(tuple_(C.tx, C.seq) > (tx, seq))
        if not recent:
            stmt = stmt.where(C.tx < high)
    else:
        stmt = stmt.where(C.seq > seq)
    # SQLite only uses the rowid range scan if the redundant tx sort is omitted.
    stmt = stmt.order_by(C.tx, C.seq) if pg else stmt.order_by(C.seq)
    rows = (await db.execute(stmt.limit(201))).all()
    ids = {row.candidate_id for row in rows[:200]}
    people = list(await db.scalars(_compact(select(CandidateModel).where(
        CandidateModel.id.in_(ids))))) if ids else []
    if rows:
        tx, seq, _ = rows[min(199, len(rows) - 1)]
    if pg and not recent and len(rows) <= 200:
        tx, seq = max(tx, high), 0
    return {"cursor": f"{tx}:{seq}", "items": [_to_response_item(p, True) for p in people],
            "deleted": sorted(ids - {p.id for p in people}), "more": len(rows) > 200}


def _own_applications(stmt, principal):
    return stmt.where(CandidateModel.email == principal.email, CandidateModel.authorization_status.in_(
        ["authorized", "credentials_sent", "portal_accessed"]))


def _line(data):
    return (json.dumps(data, separators=(",", ":")) + "\n").encode()


async def _candidate_stream(bind, principal, token, cursor):
    # Subscribe before catch-up. An event during a read stays set for the next
    # pass. Never hold a database connection while waiting on a client or event.
    previous = None
    with subscribe(bind, personal=principal.role == "candidate") as pending:
        pending.set()
        while decode_access_token(token) == principal:
            try:
                await asyncio.wait_for(pending.wait(), timeout=20)
            except asyncio.TimeoutError:
                yield b"\n"  # Transport keepalive only. No candidate query.
                continue
            pending.clear()
            seek = cursor
            recent = False
            while True:
                async with AsyncSession(bind, expire_on_commit=False) as db:
                    if decode_access_token(token) != principal or not await current_identity(db, principal):
                        return
                    if principal.role == "candidate":
                        rows = await db.scalars(_own_applications(select(CandidateModel), principal)
                                                .order_by(CandidateModel.id))
                        data = {"items": [_to_response_item(row) for row in rows]}
                    else:
                        data = await _changes(seek, db, recent=recent)
                if principal.role == "candidate":
                    if data != previous:
                        previous = data
                        yield _line(data)
                    break
                seek = data["cursor"]
                if not recent:
                    cursor = seek
                    yield _line(data)
                elif data["items"] or data["deleted"]:
                    # A long-running PostgreSQL transaction can hold back the
                    # safe cursor. Deliver visible rows now without skipping it.
                    yield _line({**data, "cursor": cursor})
                if data["more"]:
                    continue
                if recent or bind.dialect.name != "postgresql":
                    break
                recent = True


@router.get("/stream", response_class=StreamingResponse)
async def stream_candidates(
    request: Request,
    cursor: str | None = Query(None, pattern=_CURSOR),
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
):
    if principal.role == "hr" and not cursor:
        raise HTTPException(422, "An initial candidate cursor is required.")
    if principal.role != "hr" and (principal.role != "candidate" or cursor is not None):
        raise HTTPException(403, "HR access required for the candidate change feed.")
    token = request.headers["authorization"].partition(" ")[2]
    # Release the authentication query's connection before the response streams.
    await db.commit()
    return StreamingResponse(
        _candidate_stream(db.bind, principal, token, cursor),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
    )


@router.get("/{candidate_id}/detail", dependencies=[Depends(require_hr)])
async def detail(candidate_id: str, db: AsyncSession = Depends(get_db_session)):
    row = await db.get(CandidateModel, candidate_id)
    if not row:
        raise HTTPException(404, "Candidate not found")
    return _to_response_item(row)


@router.get("", response_model=CandidateListResponse)
async def get_candidates(
    after: str | None = Query(None, max_length=64),
    job_id: str | None = Query(None, max_length=64),
    stage: str | None = Query(None, max_length=16),
    search: str | None = Query(None, max_length=128),
    compact: bool = False,
    limit: int = Query(200, ge=1, le=500),
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db_session),
) -> CandidateListResponse:
    stmt = select(CandidateModel)
    if principal.role == "candidate":
        stmt = _own_applications(stmt, principal)
    if job_id:
        stmt = stmt.where(CandidateModel.job_id == job_id)
    if stage:
        stmt = stmt.where(CandidateModel.pipeline_stage == stage)
    if search:
        stmt = stmt.where(or_(*(field.icontains(search.strip(), autoescape=True) for field in
                               (CandidateModel.candidate_name, CandidateModel.email, CandidateModel.job_role))))
    if compact:
        stmt = _compact(stmt)
    if after:
        stmt = stmt.where(CandidateModel.id > after)
    stmt = stmt.order_by(CandidateModel.id.asc()).limit(limit + 1)
    result = await db.execute(stmt)
    items = result.scalars().all()
    return CandidateListResponse(items=[_to_response_item(item, compact) for item in items[:limit]],
                                 nextCursor=items[limit-1].id if len(items) > limit else None)


@router.post(
    "/authorize",
    response_model=CandidateAuthorizationResponse,
    dependencies=[Depends(require_hr)],
)
async def authorize_candidate(
    payload: CandidateAuthorizationRequest,
    db: AsyncSession = Depends(get_db_session),
) -> CandidateAuthorizationResponse:
    """Authorize portal access and invite candidates who need to choose a password."""
    settings = get_settings()
    candidate = await db.scalar(
        select(CandidateModel).where(CandidateModel.id == payload.candidateId)
    )

    if not candidate:
        return CandidateAuthorizationResponse(
            success=False,
            message="Candidate not found",
            candidateId=payload.candidateId,
        )

    job = await db.get(JobPostingModel, candidate.job_id) if candidate.job_id else None
    if (
        job is None
        or candidate.pipeline_stage != "Screen"
        or candidate.ats_score < job.required_ats
        or not job.is_active
        or candidate.status not in {"pending", "selected"}
    ):
        raise HTTPException(
            status_code=409,
            detail="Candidates must pass the job's ATS threshold and enter Screening before portal authorization.",
        )

    email = candidate.email.strip().lower()
    matches = func.lower(CandidateModel.email) == email
    # Serialize invitations for applications sharing a mailbox.
    applications = list(await db.scalars(select(CandidateModel).where(matches).order_by(CandidateModel.id).with_for_update()))
    existing_hash = next((row.password_hash for row in applications if row.password_hash), None)
    invite = await db.get(CandidateSetupModel, email)
    now = int(time.time())
    mail_key = None
    message = "Existing candidate access is ready."
    if not existing_hash and (not invite or invite.expires <= now):
        token = secrets.token_urlsafe(32)
        if invite:
            invite.digest, invite.expires = digest(token), now + 48*3600
        else:
            db.add(CandidateSetupModel(email=email, digest=digest(token), expires=now + 48*3600))
        await db.flush()
        mail_key = queue_mail(db, "authorization", email, candidate=candidate.id, digest=digest(token),
                              kwargs=dict(recipient_email=email, candidate_name=candidate.candidate_name,
                                          job_title=candidate.job_role, setup_url=portal_link(
                                              settings.candidate_portal_url, fragment="setup-candidate="+token,
                                              audience="candidate")))
        message = "Candidate setup invitation sent."
    elif not existing_hash:
        message = "A current setup invitation has already been sent."

    await db.execute(update(CandidateModel).where(CandidateModel.id == candidate.id).values(password_hash=existing_hash,
                     authorization_status="credentials_sent", status="selected"))
    await db.commit()
    if mail_key and not await deliver(db.bind, mail_key):
        return CandidateAuthorizationResponse(success=False, message="Setup email failed. Check SMTP and retry.",
                                              candidateId=payload.candidateId, email=email)
    return CandidateAuthorizationResponse(success=True, message=message, candidateId=payload.candidateId, email=email)


@router.patch(
    "/{candidate_id}/stage",
    response_model=CandidateStageResult,
    response_model_exclude_none=True,
    dependencies=[Depends(require_hr)],
)
async def move_candidate(
    candidate_id: str,
    payload: CandidateStageUpdate,
    db: AsyncSession = Depends(get_db_session),
):
    candidate = await db.get(CandidateModel, candidate_id)
    if candidate is None:
        raise HTTPException(status_code=404, detail="Candidate not found")

    version = payload.expectedRevision or candidate.revision
    changed = await db.execute(update(CandidateModel).where(
        CandidateModel.id == candidate_id, CandidateModel.revision == version,
        CandidateModel.pipeline_stage == candidate.pipeline_stage, CandidateModel.status == candidate.status,
    ).values(revision=version + 1))
    if not changed.rowcount:
        raise HTTPException(409, "This application changed. Refresh before moving it.")
    mail_key = None
    result = CandidateStageResult(stage=payload.stage, revision=version + 1 if payload.expectedRevision else None)
    restored_stage = None
    if candidate.pipeline_stage == "Archived" and payload.stage != "Archived":
        restored_stage = await cancel_pending_decision(db, candidate_id)
        if payload.stage == "Hired" and restored_stage is None:
            # Archiving an existing hire suppresses the rejection notice. Restoring
            # that hire is not a new acceptance, including for pre-existing hires.
            notice = await db.get(ApplicationDecisionNoticeModel, candidate_id)
            if notice and notice.status == "suppressed":
                restored_stage = notice.previous_stage
    # Undoing an archive must not issue a second screening invitation.
    entering_screen = payload.stage == "Screen" and "Screen" not in (candidate.pipeline_stage, restored_stage)
    if (
        payload.stage in {"Interview", "Onsite", "Offer", "Hired"}
        and candidate.pipeline_stage in (None, "Applied", "Screen")
    ):
        job = await db.get(JobPostingModel, candidate.job_id) if candidate.job_id else None
        assessment = (
            await db.get(CandidateScreeningAssessmentModel, (candidate_id, job.id))
            if job
            else None
        )
        if assessment is None or assessment.status != "completed":
            raise HTTPException(
                status_code=409,
                detail="Complete the assigned screening tests before moving beyond Screening.",
            )

    if entering_screen:
        if candidate.pipeline_stage not in (None, "Applied"):
            raise HTTPException(
                status_code=409,
                detail="A candidate must be in Applied before moving to Screening.",
            )
        job = await db.get(JobPostingModel, candidate.job_id) if candidate.job_id else None
        if job is None:
            raise HTTPException(status_code=409, detail="The candidate's job is unavailable.")
        if not job.is_active:
            raise HTTPException(status_code=409, detail="This job is closed.")
        if candidate.status not in {"pending", "selected"}:
            raise HTTPException(status_code=409, detail="The candidate's résumé analysis is not complete.")
        if candidate.ats_score < job.required_ats:
            raise HTTPException(
                status_code=409,
                detail=f"The candidate has not met this job's {job.required_ats}% ATS threshold.",
            )

        email = candidate.email.strip().lower()
        applications = list(
            await db.scalars(
                select(CandidateModel)
                .where(func.lower(CandidateModel.email) == email)
                .order_by(CandidateModel.id)
                .with_for_update()
            )
        )
        existing_hash = next(
            (application.password_hash for application in applications if application.password_hash),
            None,
        )
        settings = get_settings()
        setup_required = existing_hash is None
        invite = await db.get(CandidateSetupModel, email)
        if setup_required:
            token = secrets.token_urlsafe(32)
            now = int(time.time())
            if invite is None:
                invite = CandidateSetupModel(
                    email=email, digest=digest(token), expires=now + 48 * 3600
                )
                db.add(invite)
            else:
                invite.digest = digest(token)
                invite.expires = now + 48 * 3600
            setup_url = portal_link(
                settings.candidate_portal_url,
                fragment="setup-candidate=" + token,
                audience="candidate",
            )
        else:
            setup_url = portal_link(settings.candidate_portal_url, audience="candidate")

        candidate.authorization_status = "credentials_sent"
        candidate.password_hash = existing_hash
        candidate.status = "selected"
        candidate.pipeline_stage = "Screen"
        candidate.stage_entered_at = datetime.now(timezone.utc)
        tests = [
            (
                {"aptitude": "Aptitude & reasoning", "verbal": "Verbal ability", "coding": "Problem-solving coding"}.get(kind, kind),
                {"aptitude": 25, "verbal": 25, "coding": len(job.coding_questions or []) or 3}.get(kind, 0),
            )
            for kind in (job.assessment_plan or ["aptitude", "verbal", "coding"])
        ]
        mail_key = queue_mail(db, "screening", email, candidate=candidate.id,
                              digest=digest(token) if setup_required else None,
                              kwargs=dict(recipient_email=email, candidate_name=candidate.candidate_name,
                                          job_title=job.title, setup_url=setup_url, tests=tests,
                                          setup_required=setup_required))
    elif candidate.pipeline_stage != payload.stage:
        if payload.stage == "Archived":
            await queue_decisions(db, [candidate])
        candidate.stage_entered_at = datetime.now(timezone.utc)
        candidate.pipeline_stage = payload.stage
        if payload.stage == "Hired" and restored_stage != "Hired":
            email = candidate.email.strip().lower()
            try:
                validate_email(email, check_deliverability=False)
            except EmailNotValidError:
                # Imported applications can have a placeholder @bulk.local address.
                result.hireEmail = "invalid_address"
            else:
                mail_key = await queue_hire_mail(db, candidate, email)
    await db.commit()
    if mail_key:
        sent = await deliver(db.bind, mail_key)
        if payload.stage == "Hired":
            result.hireEmail = "sent" if sent else "failed"
        elif not sent:
            raise HTTPException(502, "Screening saved. Email failed. Refresh and retry portal authorization.")
    return result


@router.delete(
    "/archive",
    response_model=dict,
    dependencies=[Depends(require_hr)],
)
async def delete_archived_candidates(db: AsyncSession = Depends(get_db_session)) -> dict:
    archived = list(await db.scalars(
        select(CandidateModel).where(
            or_(
                CandidateModel.pipeline_stage == "Archived",
                CandidateModel.pipeline_stage.is_(None) & (CandidateModel.status == "rejected"),
            )
        ).order_by(CandidateModel.id).with_for_update()
    ))
    candidate_ids = [item.id for item in archived]
    await queue_decisions(db, archived, deleting=True)
    await _delete_candidate_dependents(db, candidate_ids)
    if candidate_ids:
        await db.execute(delete(CandidateModel).where(CandidateModel.id.in_(candidate_ids)))
    await db.commit()
    return {
        "deleted": bool(candidate_ids),
        "candidateIds": candidate_ids,
        "count": len(candidate_ids),
    }


@router.delete(
    "/{candidate_id}",
    response_model=dict,
    dependencies=[Depends(require_hr)],
)
async def delete_candidate(candidate_id: str, db: AsyncSession = Depends(get_db_session)) -> dict:
    item = await db.scalar(select(CandidateModel).where(CandidateModel.id == candidate_id))
    if item is None:
        return {"deleted": False, "candidateId": candidate_id}

    if item.pipeline_stage == "Archived" or (item.pipeline_stage is None and item.status == "rejected"):
        await queue_decisions(db, [item], deleting=True)
    await _delete_candidate_dependents(db, [candidate_id])
    await db.delete(item)
    await db.commit()
    return {"deleted": True, "candidateId": candidate_id}




@router.get("/{candidate_id}/resume")
async def download_resume(candidate_id: str, db: AsyncSession = Depends(get_db_session),
                          principal: AuthenticatedPrincipal = Depends(get_current_principal)):
    from fastapi.responses import Response
    from app.services.storage.supabase_storage import read_application_resume
    row = await db.get(CandidateModel, candidate_id)
    if not row or not row.job_id or not row.resume_file_url or (principal.role != "hr" and
            (row.email != principal.email or row.authorization_status not in {"authorized","credentials_sent","portal_accessed"})):
        raise HTTPException(404, "Document unavailable")
    try:
        source = row.job_id, row.id, row.resume_file_url
        await db.rollback()
        name, content = await asyncio.to_thread(read_application_resume, *source)
    except (OSError, ValueError) as exc:
        raise HTTPException(404, "Document unavailable") from exc
    extension = "pdf" if name.lower().endswith(".pdf") else "txt"
    return Response(content, media_type="application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="resume.{extension}"',
                             "X-Content-Type-Options":"nosniff","Cache-Control":"private, no-store"})
