"""Transactional delivery. Never replay an ambiguous SMTP handoff automatically."""
import asyncio
import json
import logging
import secrets
import time
from dataclasses import asdict

from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models.recruitment import (
    CandidateModel, CandidateSetupModel, InterviewLoopModel, RecruiterInviteModel,
    RecruiterNoticeModel as Notice, WorkItem,
)
from app.services.connected_accounts import _cipher
from app.services.email_service import EmailService
from app.services.mail_templates import MailBody

logger = logging.getLogger(__name__)


def queue_mail(db, kind, email, *, body=None, key=None, **data):
    key = key or "mail:" + secrets.token_hex(20)
    if body:
        data["body"] = asdict(body)
    content = json.dumps(dict(kind=kind, email=email, **data)).encode()
    encrypted = _cipher(key, "outbox").encrypt(content).decode()
    # The request gets the first attempt. A worker can recover unclaimed mail.
    db.add(WorkItem(key=key, kind="mail", due=int(time.time()) + 120,
                    payload={"envelope": encrypted}))
    return key


def hire_mail_key(candidate_id):
    return "mail:hired:" + candidate_id


async def queue_hire_mail(db, candidate, email):
    # Flush the stage change first so competing acceptance requests serialize on
    # the candidate row. One key per application also covers undo and re-entry.
    await db.flush()
    key = hire_mail_key(candidate.id)
    if await db.get(WorkItem, key) is not None:
        return None
    return queue_mail(
        db, "hired", email, key=key, candidate=candidate.id,
        kwargs=dict(recipient_email=email, candidate_name=candidate.candidate_name.strip(),
                    job_title=candidate.job_role.strip()),
    )


def _notice(data):
    return (Notice.job_id == data["job"], Notice.email == data["email"],
            Notice.signature == data["signature"], Notice.status == "sending")


async def _current(db, data):
    if data["kind"] == "timeline":
        loop = await db.get(InterviewLoopModel, data["candidate"])
        return loop and loop.booked and loop.version == data["version"]
    if data["kind"] == "assignment":
        from sqlalchemy import select
        return await db.scalar(select(Notice.email).where(*_notice(data)))
    candidate = await db.get(CandidateModel, data["candidate"])
    expected_stage = "Hired" if data["kind"] == "hired" else "Screen"
    if (not candidate or candidate.pipeline_stage != expected_stage
            or candidate.email.strip().lower() != data["email"]):
        return False
    if data.get("digest"):
        invite = await db.get(CandidateSetupModel, data["email"])
        return invite and invite.digest == data["digest"] and invite.expires > time.time()
    return True


def _send(data):
    if data["kind"] in ("timeline", "assignment"):
        from app.services.recruiter_notifications import send_message
        send_message(data["email"], data["subject"], MailBody(**data["body"]))
        return True
    settings = get_settings()
    service = EmailService(settings.smtp_server, settings.smtp_port,
                           settings.smtp_sender_email, settings.smtp_sender_password)
    kwargs = data["kwargs"]
    if data["kind"] == "hired":
        return service.send_hired_email(**kwargs)
    if data["kind"] == "submission":
        return service.send_screening_submission_email(**kwargs)
    if data["kind"] == "screening":
        kwargs["tests"] = [tuple(row) for row in kwargs["tests"]]
        return service.send_screening_access_email(**kwargs)
    return service.send_authorization_email(**kwargs)


async def deliver(bind, key):
    async with AsyncSession(bind, expire_on_commit=False) as db:
        claimed = await db.execute(update(WorkItem).where(
            WorkItem.key == key, WorkItem.kind == "mail"
        ).values(kind="mail_sending", due=None, attempts=WorkItem.attempts + 1))
        if not claimed.rowcount:
            return False
        item = await db.get(WorkItem, key)
        data = json.loads(_cipher(key, "outbox").decrypt(item.payload["envelope"].encode()))
        if not await _current(db, data):
            await db.delete(item)
            await db.commit()
            return False
        await db.commit()
        try:
            sent = await asyncio.to_thread(_send, data)
        except Exception as exc:
            logger.warning("mail_transport_failure type=%s", type(exc).__name__)
            sent = False
        if data["kind"] == "assignment":
            await db.execute(update(Notice).where(*_notice(data)).values(status="sent" if sent else "failed"))
            if not sent and data.get("digest"):
                await db.execute(delete(RecruiterInviteModel).where(
                    RecruiterInviteModel.email == data["email"], RecruiterInviteModel.digest == data["digest"]))
        if sent and data["kind"] == "hired":
            # Retain only the receipt, without the address or message content.
            item.kind = "mail_sent"
            item.payload = {}
        elif sent:
            await db.delete(item)
        else:
            logger.warning("mail_failed key=%s type=%s", key, data["kind"])
            if data["kind"] in ("screening", "authorization") and data.get("digest"):
                await db.execute(delete(CandidateSetupModel).where(
                    CandidateSetupModel.email == data["email"], CandidateSetupModel.digest == data["digest"]))
            item.kind = "mail_failed"
            item.payload = {"type": data["kind"], "candidate": data.get("candidate"), "at": int(time.time())}
        await db.commit()
        return sent
