"""Integration checks using disposable SQL and Redis instances."""
import asyncio
import os
import unittest
from unittest.mock import AsyncMock, patch

import fakeredis.aioredis
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import AuthenticatedPrincipal, get_current_principal
from app.api.router import api_router
from app.core import coordination, queue
from app.db.models.recruitment import Base, CandidateModel, WorkItem, UserModel, JobPostingModel
from app.db.session import get_db_session
from app.services import maintenance, operations


class ScalingTests(unittest.TestCase):
    def setUp(self):
        engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        self.sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
        self.addCleanup(lambda: asyncio.run(engine.dispose()))

        async def setup():
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            async with self.sessions() as db:
                db.add(UserModel(email="admin@example.com", password_hash="unused", role="admin"))
                for index in range(5):
                    db.add(CandidateModel(id=f"c{index}", candidate_name=f"Applicant {index}", job_id="j",
                        job_role="Engineer", status="pending", pipeline_stage="Applied", experience="4 years",
                        ats_score=80, suitability=70, email="person@example.com", projects=[]))
                await db.commit()
        asyncio.run(setup())

        async def database():
            async with self.sessions() as db:
                yield db
        server = FastAPI()
        server.include_router(api_router)
        server.dependency_overrides[get_db_session] = database
        server.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal("hr", "admin@example.com", "1")
        self.client = TestClient(server, base_url="https://testserver/api/v1/")
        self.addCleanup(self.client.close)

    def test_pages_and_counts(self):
        first = self.client.get("candidates?limit=2&job_id=j&compact=true").json()
        self.assertEqual(first["nextCursor"], "c1")
        second = self.client.get("candidates?after=c1&limit=2&stage=Applied&search=Applicant").json()
        self.assertEqual([c["id"] for c in second["items"]], ["c2", "c3"])
        self.assertEqual(self.client.get("candidates?limit=501").status_code, 422)
        self.assertEqual(self.client.get("dashboard").json()["metrics"]["totalApplicants"]["value"], 5)
        self.assertEqual(self.client.get("candidates/c1/detail").json()["projects"], [])

    def test_interview_and_coding_read_models(self):
        from app.api.v1.coding.router import active_coding_test
        from app.services.meeting_scheduler_service import shortlist_candidates_for_tr, list_meetings

        async def exercise():
            async with self.sessions() as db:
                self.assertEqual(await shortlist_candidates_for_tr(db, threshold=75), [])
                self.assertEqual(await list_meetings(db), [])
                principal = AuthenticatedPrincipal("candidate", "person@example.com", "c1")
                self.assertFalse(await active_coding_test(db, principal))
        asyncio.run(exercise())

    def test_conflicting_stage_and_offer_changes(self):
        path = "candidates/c1/stage"
        body = dict(stage="Archived", expectedRevision=1)
        self.assertEqual(self.client.patch(path, json=body).status_code, 200)
        self.assertEqual(self.client.patch(path, json=body).status_code, 409)
        path = "recruiter/decisions/c2/offer"
        terms = dict(status="Approved", salary=50000, currency="USD", expectedRevision=0)
        self.assertEqual(self.client.put(path, json=terms).status_code, 200)
        self.assertEqual(self.client.put(path, json=terms).status_code, 409)
        terms.update(status="Sent", expectedRevision=1)
        self.assertEqual(self.client.put(path, json=dict(terms, salary=60000)).status_code, 409)
        self.assertEqual(self.client.put(path, json=terms).status_code, 200)

    def test_clone_job_with_saved_or_replaced_description(self):
        async def seed():
            async with self.sessions() as db:
                db.add(JobPostingModel(id="j", title="Engineer", required_ats=50,
                    jd_file_name="role.pdf", jd_file_url="https://example.org/role.pdf",
                    jd_text="Software engineering " * 20, apply_slug="engineer", is_active=False,
                    assessment_plan=["aptitude"], questions_locked=True))
                await db.commit()
        asyncio.run(seed())
        data = dict(title="Senior Engineer", requiredAts=50, assessmentPlan='["aptitude"]')
        self.assertEqual(self.client.post("jobs", data=data).status_code, 422)
        self.assertEqual(self.client.post("jobs", data=dict(data, cloneFromJobId="missing")).status_code, 404)
        data["cloneFromJobId"] = "j"
        self.assertEqual(self.client.post("jobs", data=dict(data, title=" ENGINEER ")).status_code, 422)
        headers = {"Prefer": "respond-async", "Idempotency-Key": "clone-test-123"}
        with patch("app.api.v1.jobs.router._try_upload_bytes") as upload:
            first = self.client.post("jobs", data=data, headers=headers)
            self.assertEqual(first.status_code, 202, first.text)
            self.assertEqual(self.client.post("jobs", data=data, headers=headers).json(), first.json())
            upload.assert_not_called()

        async def work():
            item = await queue.claim(self.sessions)
            with patch("app.api.v1.jobs.router.generate_screening_questions",
                       new=AsyncMock(return_value=[{"id": "q1"}])) as generate:
                await operations.execute(item, self.sessions)
                generate.assert_awaited()
            async with self.sessions() as db:
                clone = (await db.scalars(select(JobPostingModel).where(JobPostingModel.id != "j"))).one()
                source = await db.get(JobPostingModel, "j")
                self.assertEqual((source.title, source.is_active, source.questions_locked), ("Engineer", False, True))
                self.assertEqual(clone.title, "Senior Engineer")
                self.assertNotEqual(clone.apply_slug, source.apply_slug)
                self.assertTrue(clone.is_active)
                self.assertFalse(clone.questions_locked)
                self.assertEqual(clone.jd_text, source.jd_text)
                self.assertEqual(clone.jd_file_url, source.jd_file_url)
                self.assertEqual(await db.scalar(select(func.count()).select_from(CandidateModel)
                                                 .where(CandidateModel.job_id == "j")), 5)
                self.assertEqual(await db.scalar(select(func.count()).select_from(CandidateModel)), 5)
        asyncio.run(work())

        with (patch("app.api.v1.jobs.router.extract_text_from_uploaded_document", return_value="New description " * 20),
              patch("app.api.v1.jobs.router._try_upload_bytes", return_value="https://example.org/new.pdf"),
              patch("app.api.v1.jobs.router.generate_screening_questions", new=AsyncMock(return_value=[{"id": "q2"}]))):
            replacement = self.client.post("jobs", data=dict(data, title="Lead Engineer"),
                files={"jdFile": ("new.pdf", b"%PDF-1.4", "application/pdf")})
            self.assertEqual(replacement.status_code, 200, replacement.text)
            self.assertEqual(replacement.json()["jdFileName"], "new.pdf")
        self.client.app.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal(
            "candidate", "person@example.com", "c1")
        self.assertEqual(self.client.post("jobs", data=data).status_code, 403)

    def test_deferred_job_and_replay(self):
        def submit(title):
            return self.client.post("jobs", data=dict(title=title, requiredAts=50, assessmentPlan='["aptitude"]'),
                files={"jdFile": ("role.pdf", b"%PDF-1.4", "application/pdf"),
                       "bulkResumes": ("resume.txt", b"Test Person", "text/plain")},
                headers={"Prefer": "respond-async", "Idempotency-Key": "request123"})

        with patch("app.api.v1.jobs.router.extract_text_from_uploaded_document", return_value="Software engineering " * 20), \
             patch("app.api.v1.jobs.router._try_upload_bytes", return_value="https://example.org/role.pdf"):
            first = submit("New job")
            self.assertEqual(first.status_code, 202, first.text)
            self.assertEqual(submit("New job").json(), first.json())
            self.assertEqual(submit("Edited").status_code, 409)
        path = "jobs/operations/" + first.json()["operation"]
        self.assertEqual(self.client.get(path).json()["status"], "queued")

        async def work():
            item = await queue.claim(self.sessions)
            self.assertIsNone(await queue.claim(self.sessions))
            with patch("app.api.v1.jobs.router.generate_screening_questions",
                       new=AsyncMock(return_value=[{"id": "q1"}])), \
                 patch("app.services.storage.supabase_storage.read_application_resume",
                       return_value=("resume.txt", b"Test Person test@example.com software engineer")):
                await operations.execute(item, self.sessions)
            async with self.sessions() as db:
                self.assertEqual(await db.scalar(select(func.count()).select_from(JobPostingModel)), 1)
                self.assertEqual(await db.scalar(select(func.count()).select_from(CandidateModel)), 6)
                self.assertEqual(await db.scalar(select(func.count()).select_from(WorkItem)
                                                 .where(WorkItem.kind == "application")), 1)
            await maintenance.prune(self.sessions)
        asyncio.run(work())
        self.assertEqual(self.client.get(path).json()["status"], "done")
        self.assertEqual(len(self.client.get("jobs?limit=1").json()["items"]), 1)

    def test_booking_replay_is_owner_scoped(self):
        path = "interviews/loops/c1"
        payload = {"version": 1, "booked": True,
                   "sessions": [{"row": i, "start": 3 * i} for i in range(4)]}
        headers = {"Prefer": "respond-async", "Idempotency-Key": "book-once"}
        first = self.client.put(path, json=payload, headers=headers)
        self.assertEqual(first.status_code, 202, first.text)
        self.assertEqual(self.client.put(path, json=payload, headers=headers).json(), first.json())
        changed = self.client.put(path, json=dict(payload, version=2), headers=headers)
        self.assertEqual(changed.status_code, 409)
        key = first.json()["operation"]

        async def work():
            from fastapi import HTTPException
            async with self.sessions() as db:
                with self.assertRaises(HTTPException) as denied:
                    await operations.status(db, "another@example.com", key)
                self.assertEqual(denied.exception.status_code, 404)
            item = await queue.claim(self.sessions, kinds=("booking",))
            with patch("app.services.interview_booking.save", new=AsyncMock(return_value={"booked": True})) as saved:
                await operations.execute(item, self.sessions)
                saved.assert_awaited_once()
            self.assertIsNone(await queue.claim(self.sessions))
        asyncio.run(work())
        self.assertEqual(self.client.get("jobs/operations/" + key).json()["result"], {"booked": True})

    def test_application_receipt_survives_client_retry(self):
        async def seed():
            async with self.sessions() as db:
                db.add(JobPostingModel(id="j", title="Engineer", required_ats=80,
                                       jd_file_name="role.pdf", jd_text="Software engineering " * 20,
                                       apply_slug="engineer"))
                await db.commit()
        asyncio.run(seed())

        def submit(name):
            return self.client.post("jobs/public/engineer/apply",
                                    data={"fullName": name, "email": "person@example.com"},
                                    files={"resume": ("resume.pdf", b"%PDF-1.4", "application/pdf")},
                                    headers={"Idempotency-Key": "one-application"})

        with patch("app.api.v1.jobs.router.extract_text_from_uploaded_document", return_value="Developer " * 30), \
             patch("app.api.v1.jobs.router._try_upload_bytes", return_value="private") as upload:
            first = submit("Test Person")
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(submit("Test Person").json()["candidateId"], first.json()["candidateId"])
            self.assertEqual(submit("Different Person").status_code, 409)
            upload.assert_called_once()

    def test_queue_capacity_and_lost_lease(self):
        async def exercise():
            from fastapi import HTTPException
            with patch.object(queue.get_settings(), "max_pending_jobs", 1):
                async with self.sessions() as db:
                    await queue.enqueue_job("process_candidate_application", "a", {}, db=db)
                    with self.assertRaises(HTTPException):
                        await queue.enqueue_job("process_candidate_application", "b", {}, db=db)
                    await db.commit()
            old = await queue.claim(self.sessions, lease=0)
            fresh = await queue.claim(self.sessions)
            await queue.finish(self.sessions, old)
            async with self.sessions() as db:
                self.assertFalse(await queue.owns(db, old))
                self.assertTrue(await queue.owns(db, fresh))
            await queue.finish(self.sessions, fresh)
            async with self.sessions() as db:
                self.assertIsNone(await db.get(WorkItem, old.key))
        asyncio.run(exercise())


class RunnerTests(unittest.TestCase):
    def test_runner_requires_its_own_credential(self):
        from app.runner import app
        from app.core.config import get_settings
        body = {"type": "coding", "language": "python", "code": "print(42)", "test_cases": [{"input": ""}]}
        secret = "a" * 48
        with TestClient(app) as client, patch.object(get_settings(), "sandbox_secret", secret), \
             patch("app.runner.evaluate_local", new=AsyncMock(return_value={"total": 1, "passed": 1})) as run:
            self.assertEqual(client.post("/evaluate", json=body).status_code, 403)
            run.assert_not_called()
            response = client.post("/evaluate", headers={"Authorization": "Bearer " + secret}, json=body)
            self.assertEqual(response.json(), {"total": 1, "passed": 1})
            run.assert_awaited_once()


class SharedTests(unittest.IsolatedAsyncioTestCase):
    async def test_admission_and_owner_replacement(self):
        client = fakeredis.aioredis.FakeRedis(decode_responses=True)
        self.addAsyncCleanup(client.aclose)
        with patch.object(coordination, "client", client):
            self.assertTrue(await coordination.admit("one", "auth", 1))
            self.assertFalse(await coordination.admit("one", "auth", 1))
            self.assertTrue(await coordination.admit("two", "auth", 1))
            await client.set("room", "new")
            self.assertFalse(await coordination.change_owner("room", "old", release=True))
            self.assertEqual(await client.get("room"), "new")
            self.assertTrue(await coordination.change_owner("room", "new", release=True))

    async def test_room_participants_exchange_signals(self):
        class Socket:
            def __init__(self):
                self.sent = asyncio.Queue()
                self.incoming = asyncio.Queue()
                self.receive_text = self.incoming.get
                self.send_json = self.sent.put

            async def read(self):
                return await asyncio.wait_for(self.sent.get(), 3)

        redis_url = os.getenv("HIRE_TEST_REDIS")
        client = (coordination.Redis.from_url(redis_url, decode_responses=True) if redis_url
                  else fakeredis.aioredis.FakeRedis(decode_responses=True))
        self.addAsyncCleanup(client.aclose)
        with patch.object(coordination, "client", client):
            hr, candidate = Socket(), Socket()
            tasks = [asyncio.create_task(coordination.relay(hr, "meeting", "hr", AsyncMock()))]
            try:
                self.assertEqual((await hr.read())["roles"], [])
                tasks.append(asyncio.create_task(coordination.relay(candidate, "meeting", "candidate", AsyncMock())))
                self.assertEqual((await candidate.read())["roles"], ["hr"])
                self.assertEqual((await hr.read())["type"], "participant-joined")
                await hr.incoming.put('{"type":"offer"}')
                self.assertEqual((await candidate.read())["payload"], {"type": "offer"})
                await candidate.incoming.put('{"type":"answer"}')
                self.assertEqual((await hr.read())["payload"], {"type": "answer"})
                tasks[1].cancel()
                self.assertEqual((await hr.read())["type"], "participant-left")
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
