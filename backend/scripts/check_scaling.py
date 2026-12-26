"""Verify triggers after Alembic on a fresh throwaway CI database."""
import asyncio
import sys
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select

from app.api.v1.candidates.router import changes
from app.core.config import get_settings
from app.db.models.recruitment import CandidateModel, CandidateChange
from app.db.session import AsyncSessionLocal, engine
from app.services.candidate_events import listen_postgres, subscribe


async def check_postgres_notifications():
    """Use separate connections for the worker commit and the API listener."""
    with subscribe(engine) as wake:
        listener = asyncio.create_task(listen_postgres(engine))
        try:
            await asyncio.wait_for(wake.wait(), 10)  # LISTEN is ready
            wake.clear()
            async with AsyncSessionLocal() as worker:
                row = CandidateModel(id=uuid4().hex, candidate_name="Smoke", job_role="Engineer",
                                     status="processing", pipeline_stage="Applied", experience="3 years",
                                     ats_score=0, suitability=0, email="push@example.com")
                worker.add(row)
                await worker.flush()
                assert not wake.is_set()
                await worker.commit()
                await asyncio.wait_for(wake.wait(), 5)
                wake.clear()
                row.status = "pending"
                await worker.commit()
                await asyncio.wait_for(wake.wait(), 5)
                await worker.delete(row)
                await worker.commit()
        finally:
            listener.cancel()
            await asyncio.gather(listener, return_exceptions=True)


async def check():
    if get_settings().app_env != "test":
        raise SystemExit("Use APP_ENV=test with a fresh, disposable database")
    async with AsyncSessionLocal() as db:
        if await db.scalar(select(CandidateModel.id).limit(1)) is not None:
            raise SystemExit("Use an empty database")
        cursor = (await changes(None, db))["cursor"]
        candidate_id = uuid4().hex
        record = CandidateModel(id=candidate_id, candidate_name="Smoke", job_id="test",
                                job_role="Engineer", status="pending", pipeline_stage="Applied",
                                experience="4 years", ats_score=80, suitability=70,
                                email="smoke@example.com", projects=[])
        db.add(record)
        await db.flush()
        await db.rollback()
        assert not (await changes(cursor, db))["items"]
        db.add(record)
        await db.commit()
        added = await changes(cursor, db)
        assert len(added["items"]) == 1, added
        record.pipeline_stage = "Archived"
        await db.commit()
        updated = await changes(added["cursor"], db)
        assert len(updated["items"]) == 1, updated
        await db.delete(record)
        await db.commit()
        removed = await changes(updated["cursor"], db)
        assert removed["deleted"] == [candidate_id], removed
        assert not (await changes(removed["cursor"], db))["deleted"]
        assert len(list(await db.scalars(select(CandidateChange).where(
            CandidateChange.candidate_id == candidate_id)))) == 3
        if engine.dialect.name == "postgresql":
            # The second transaction commits first. No watermark may skip the first.
            cursor = removed["cursor"]
            await db.commit()
            async with AsyncSessionLocal() as late:
                left, right = uuid4().hex, uuid4().hex
                for session, key in ((late, left), (db, right)):
                    session.add(CandidateModel(id=key, candidate_name="Smoke", job_id="test",
                                               job_role="Engineer", status="pending", pipeline_stage="Applied",
                                               experience="4 years", ats_score=80, suitability=70,
                                               email="smoke@example.com", projects=[]))
                    await session.flush()
                await db.commit()
                held = await changes(cursor, db)
                assert not held["items"], held
                await db.commit()
                await late.commit()
                both = await changes(held["cursor"], db)
                assert {item["id"] for item in both["items"]} == {left, right}, both
                for key in (left, right):
                    await db.delete(await db.get(CandidateModel, key))
                await db.commit()
    if engine.dialect.name == "postgresql":
        await check_postgres_notifications()
    await engine.dispose()
    print("Candidate feed rollback, insert, update and delete passed")


if __name__ == "__main__":
    asyncio.run(check())
