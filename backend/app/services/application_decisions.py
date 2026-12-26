"""Transactional delivery queue for application decisions."""
import asyncio
import logging
import time

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import get_settings
from app.db.models.recruitment import ApplicationDecisionNoticeModel as Notice, CandidateModel
from app.services.email_service import EmailService

logger = logging.getLogger(__name__)
# Allow the five-second pipeline Undo action and a little network latency.
ARCHIVE_DELAY = 10
RETRY_DELAYS = (60, 300, 1800)


async def queue_decisions(db, candidates, *, deleting=False):
    """Run in the same transaction as the archive or delete, before losing the role."""
    now = int(time.time())
    rows = []
    for candidate in candidates:
        hired = candidate.pipeline_stage == "Hired"
        recipient = None
        if not hired:
            try:
                recipient = validate_email(candidate.email.strip(), check_deliverability=False).normalized
            except EmailNotValidError:
                # Bulk imports can have a synthetic @bulk.local address.
                logger.warning("Missing delivery address for application %s", candidate.id)
                continue
        rows.append(dict(
            candidate_id=candidate.id, recipient=recipient, attempts=0,
            previous_stage=candidate.pipeline_stage,
            name=None if hired else candidate.candidate_name.strip(),
            role=None if hired else candidate.job_role.strip(),
            status="suppressed" if hired else "pending",
            due_at=None if hired else now + (0 if deleting else ARCHIVE_DELAY),
        ))
    if rows:
        insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
        statement = insert(Notice).on_conflict_do_nothing(index_elements=["candidate_id"])
        await db.execute(statement, rows)


async def cancel_pending_decision(db, candidate_id):
    canceled = await db.execute(delete(Notice).where(
        Notice.candidate_id == candidate_id, Notice.status == "pending"
    ).returning(Notice.previous_stage))
    return canceled.scalar_one_or_none()


async def deliver_due_decisions(sessions):
    now = int(time.time())
    async with sessions() as db:
        keys = list(await db.scalars(
            select(Notice.candidate_id).where(Notice.due_at <= now)
            .order_by(Notice.due_at, Notice.candidate_id).limit(25)
        ))
    for key in keys:
        async with sessions() as db:
            # Claim before SMTP. An expired lease can be recovered after a restart.
            claimed = await db.execute(update(Notice).where(
                Notice.candidate_id == key, Notice.due_at <= now,
            ).values(status="sending", due_at=int(time.time()) + 300, attempts=Notice.attempts + 1))
            if not claimed.rowcount:
                continue
            notice = await db.get(Notice, key)
            candidate = await db.get(CandidateModel, key)
            if candidate and not (candidate.pipeline_stage == "Archived" or
                                  (candidate.pipeline_stage is None and candidate.status == "rejected")):
                await db.delete(notice)
                await db.commit()
                continue
            name, role, recipient, attempt = notice.name, notice.role, notice.recipient, notice.attempts
            await db.commit()

        settings = get_settings()
        mail = EmailService(settings.smtp_server, settings.smtp_port, settings.smtp_sender_email,
                            settings.smtp_sender_password)
        try:
            sent = await asyncio.to_thread(
                mail.send_application_decision_email,
                recipient_email=recipient, candidate_name=name, job_title=role,
            )
        except Exception:
            logger.exception("Decision email failed for application %s", key)
            sent = False
        if sent or attempt > len(RETRY_DELAYS):
            # Clear personal data after delivery or the last failed attempt.
            values = dict(status="sent" if sent else "failed", due_at=None,
                          name=None, role=None, recipient=None, previous_stage=None)
            if not sent:
                logger.error("Decision delivery exhausted for application %s", key)
        else:
            values = dict(status="pending", due_at=int(time.time()) + RETRY_DELAYS[attempt - 1])
        async with sessions() as db:
            await db.execute(update(Notice).where(
                Notice.candidate_id == key, Notice.attempts == attempt, Notice.status == "sending",
            ).values(**values))
            await db.commit()


async def decision_worker(engine):
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    while True:
        try:
            await deliver_due_decisions(sessions)
        except Exception:
            logger.exception("Could not process application decision emails")
        await asyncio.sleep(5)
