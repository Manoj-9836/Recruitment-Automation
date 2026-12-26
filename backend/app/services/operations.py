"""Encrypted, owner-scoped operations. No request or session crosses a worker boundary."""
import hashlib
import json
import time

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy import select

from app.db.models.recruitment import WorkItem, UserModel
from app.services.connected_accounts import _cipher


def identity(kind, owner, token):
    if not token:
        raise HTTPException(422, "An idempotency key is required.")
    return kind + ":" + hashlib.sha256(f"{owner}:{token}".encode()).hexdigest()


def seal(key, body):
    return _cipher(key, "operation").encrypt(json.dumps(body).encode()).decode()


def unpack(row):
    return json.loads(_cipher(row.key, "operation").decrypt(row.payload["envelope"].encode()))


def acknowledgement(key):
    return JSONResponse({"operation": key}, status_code=202, headers={"Retry-After": "2"})


async def enqueue(db, key, owner, fingerprint, data):
    payload = {"owner": owner, "fingerprint": fingerprint, "envelope": seal(key, data)}
    db.add(WorkItem(key=key, kind=key.split(":")[0], payload=payload, due=int(time.time())))
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        row = await db.get(WorkItem, key)
        if not row or row.payload.get("fingerprint") != fingerprint:
            raise HTTPException(409, "Use a new request key for changed details.")
    return acknowledgement(key)


async def status(db, owner, key):
    if not key.startswith(("publish:", "booking:")):
        raise HTTPException(404, "Unknown operation")
    row = await db.get(WorkItem, key)
    if not row or row.payload.get("owner") != owner:
        raise HTTPException(404, "Unknown operation")
    if row.kind == "operation_done":
        return {"status": "done", "result": unpack(row)}
    if row.kind == "operation_failed" or row.kind.startswith("dead_"):
        return {"status": "failed", "detail": row.payload.get("detail", "Operation interrupted. Refresh to reconcile.")}
    state = {"status": "running" if row.attempts else "queued"}
    if row.kind == "booking" and row.attempts:
        from app.db.models.recruitment import InterviewLoopModel
        data = unpack(row)
        loop = await db.get(InterviewLoopModel, data["candidate"])
        if loop and loop.sessions:
            op = loop.sessions[0].get("operation")
            if op:
                state["progress"] = {"stage": "zoom" if op["provider"] == "zoom" else "calendar",
                                     "current": op["session"], "total": len(loop.sessions)}
    return state


async def complete(db, item, result=None, error=None):
    from app.core.queue import owns
    if not await owns(db, item):
        raise HTTPException(409, "Operation ownership changed.")
    row = await db.get(WorkItem, item.key)
    row.kind = "operation_failed" if error else "operation_done"
    row.due = None
    row.payload = {"owner": item.payload["owner"], "fingerprint": item.payload["fingerprint"],
                   **({"detail": error} if error else {"envelope": seal(item.key, result)})}


async def execute(item, sessions):
    from app.api.v1.jobs.router import publish_draft
    from app.services import interview_booking, interview_loops
    async with sessions() as db:
        try:
            owner = item.payload["owner"]
            if not await db.scalar(select(UserModel.id).where(UserModel.email == owner, UserModel.role == "admin")):
                raise HTTPException(403, "Administrator access changed.")
            await db.commit()
            data = unpack(item)
            if item.kind == "publish":
                result = await publish_draft(db, data)
            else:
                body = interview_loops.LoopEdit.model_validate(data["body"])
                result = await interview_booking.save(db, data["candidate"], body, owner)
            await complete(db, item, result)
            await db.commit()
        except HTTPException as exc:
            await db.rollback()
            await complete(db, item, error=str(exc.detail))
            await db.commit()
