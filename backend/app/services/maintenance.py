"""Small, repeatable retention batches. Never delete ambiguous sends or active leases."""
import time
from collections import Counter, deque
from math import ceil
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select

from app.core.config import get_settings
from app.db.models.recruitment import CandidateChange, WorkItem, ConnectionRequest, CandidateSetupModel, RecruiterInviteModel


async def prune(sessions, limit=500):
    cutoff = datetime.now(timezone.utc) - timedelta(days=get_settings().retention_days)
    now = int(time.time())
    async with sessions() as db:
        for model, field, condition in (
            (CandidateChange, CandidateChange.seq, CandidateChange.created_at < cutoff),
            (WorkItem, WorkItem.key, (WorkItem.created_at < cutoff) &
             WorkItem.kind.in_(("receipt", "operation_done", "operation_failed"))),
            (ConnectionRequest, ConnectionRequest.state_hash, ConnectionRequest.expires < now),
            (CandidateSetupModel, CandidateSetupModel.digest, CandidateSetupModel.expires < now),
            (RecruiterInviteModel, RecruiterInviteModel.digest, RecruiterInviteModel.expires < now),
        ):
            order = (model.created_at, field) if model in (CandidateChange, WorkItem) else (field,)
            keys = select(field).where(condition).order_by(*order).limit(limit)
            await db.execute(delete(model).where(condition, field.in_(keys)).execution_options(synchronize_session=False))
        await db.commit()


_submissions = Counter()
_submission_ms = deque(maxlen=1000)
_queue_ms = deque(maxlen=1000)


def record_submission(status, seconds):
    _submissions[str(status)] += 1
    _submission_ms.append(round(seconds * 1000, 2))


def record_queue_delay(created):
    if created:
        _queue_ms.append(max(0, round((time.time() - created.replace(tzinfo=timezone.utc).timestamp()) * 1000, 2)))


def percentiles(samples):
    ordered = sorted(samples)
    return {f"p{p}": ordered[ceil(len(ordered) * p / 100) - 1] if ordered else None
            for p in (50, 95, 99)}


def submission_metrics():
    return {"scope": "process", "byStatus": dict(_submissions), "responseMs": percentiles(_submission_ms),
            "workerQueueMs": percentiles(_queue_ms)}


async def stats(db):
    rows = await db.execute(select(WorkItem.kind, func.count(), func.min(WorkItem.due),
                                  func.min(WorkItem.created_at)).group_by(WorkItem.kind))
    now = int(time.time())
    return {kind: {"count": count, "overdueSeconds": max(0, now - due) if due else 0,
                   "oldest": created} for kind, count, due, created in rows}
