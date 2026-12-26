"""Candidate feed tests use a private SQLite journal and real bearer tokens."""
import asyncio
import json
import unittest
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import decode_access_token
from app.api.router import api_router
from app.api.v1.candidates.router import _candidate_stream, changes
from app.db.models.recruitment import Base, CandidateModel, JobPostingModel, UserModel
from app.db.session import get_db_session
from app.services.candidate_events import subscribe
from app.utils.token_manager import get_token_manager


def candidate(key):
    return CandidateModel(id=key, candidate_name="Sam Lee", job_role="Engineer", status="pending",
                          pipeline_stage="Applied", experience="3 years", ats_score=70, suitability=75,
                          email=key + "@example.com", authorization_status="authorized")


class CandidateStreamTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        self.addAsyncCleanup(self.engine.dispose)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False, autoflush=False)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            # Same journal triggers as migration 024.
            for action in ("INSERT", "UPDATE", "DELETE"):
                row = "OLD" if action == "DELETE" else "NEW"
                await conn.exec_driver_sql(f"""CREATE TRIGGER change_{action} AFTER {action} ON candidates
                    BEGIN INSERT INTO candidate_changes(tx,candidate_id) VALUES (0,{row}.id); END""")
        async with self.sessions() as db:
            db.add(UserModel(email="hr@example.com", role="admin", password_hash="unused"))
            db.add(JobPostingModel(id="job", title="Engineer", required_ats=50, apply_slug="engineer",
                                   jd_text="Build systems", jd_file_name="role.pdf"))
            db.add(candidate("mine"))
            await db.commit()
            self.cursor = (await changes(None, db))["cursor"]
        self.hr = get_token_manager().create_hr_access_token("1", "hr@example.com")
        self.mine = get_token_manager().create_tokens("mine", "mine@example.com").access_token

        async def get_db():
            async with self.sessions() as db:
                yield db

        server = FastAPI()
        server.include_router(api_router)
        server.dependency_overrides[get_db_session] = get_db
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=server),
                                        base_url="https://testserver/api/v1/")
        self.addAsyncCleanup(self.client.aclose)

    def stream(self, token, cursor=None):
        stream = _candidate_stream(self.engine, decode_access_token(token), token, cursor)
        self.addAsyncCleanup(stream.aclose)
        return stream

    async def read(self, stream):
        return json.loads(await asyncio.wait_for(anext(stream), timeout=5))

    async def test_public_submission_and_analysis_reach_connected_hr(self):
        feed = self.stream(self.hr, self.cursor)
        self.assertFalse((await self.read(feed))["items"])
        with subscribe(self.engine, personal=True) as personal, \
             patch("app.api.v1.jobs.router._try_upload_bytes", return_value="/mock/resume.pdf"):
            submitted = await self.client.post("jobs/public/engineer/apply",
                headers={"Prefer": "respond-async"},
                data={"fullName": "Priya Rao", "email": "priya@example.com"},
                files={"resume": ("resume.pdf", b"%PDF-1.4", "application/pdf")})
            self.assertFalse(personal.is_set())
        self.assertEqual(submitted.status_code, 200, submitted.text)
        key = submitted.json()["candidateId"]
        added = await self.read(feed)
        self.assertEqual([row["id"] for row in added["items"]], [key])
        self.assertEqual(added["items"][0]["status"], "processing")
        self.assertEqual(added["items"][0]["candidateName"], "Priya Rao")
        self.assertNotIn("password_hash", added["items"][0])
        async with self.sessions() as db:
            row = await db.get(CandidateModel, key)
            row.ats_score, row.status = 94, "pending"
            await db.commit()
        scored = await self.read(feed)
        self.assertEqual(scored["items"][0]["atsScore"], 94)
        await feed.aclose()
        async with self.sessions() as db:
            await db.execute(delete(CandidateModel).where(CandidateModel.id == key))
            await db.commit()
        resumed = self.stream(self.hr, scored["cursor"])
        self.assertEqual((await self.read(resumed))["deleted"], [key])

    async def test_rollback_does_not_signal_and_bursts_drain_in_pages(self):
        with subscribe(self.engine) as pending:
            async with self.sessions() as db:
                db.add(candidate("rolled-back"))
                await db.flush()
                await db.rollback()
                self.assertFalse(pending.is_set())
                db.add_all(candidate(f"c{i}") for i in range(201))
                await db.commit()
                self.assertTrue(pending.is_set())
        stream = self.stream(self.hr, self.cursor)
        first, second = await self.read(stream), await self.read(stream)
        self.assertTrue(first["more"])
        self.assertFalse(second["more"])
        self.assertEqual(len(first["items"]), 200)
        self.assertEqual(len(second["items"]), 1)

    async def test_personal_feed_excludes_other_applications_and_rechecks_access(self):
        path = "candidates/stream?cursor=" + self.cursor
        self.assertEqual((await self.client.get(path)).status_code, 401)
        headers = {"Authorization": "Bearer " + self.mine}
        self.assertEqual((await self.client.get(path, headers=headers)).status_code, 403)
        feed = self.stream(self.mine)
        self.assertEqual([row["id"] for row in (await self.read(feed))["items"]], ["mine"])
        async with self.sessions() as db:
            db.add(candidate("someone-else"))
            await db.execute(update(CandidateModel).where(CandidateModel.id == "mine").values(ats_score=90))
            await db.commit()
        snapshot = await self.read(feed)
        self.assertEqual([row["id"] for row in snapshot["items"]], ["mine"])
        self.assertNotIn("cursor", snapshot)
        async with self.sessions() as db:
            await db.execute(update(CandidateModel).where(CandidateModel.id == "mine")
                             .values(authorization_status="pending"))
            await db.commit()
        with self.assertRaises(StopAsyncIteration):
            await self.read(feed)
