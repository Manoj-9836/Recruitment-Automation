import asyncio
import io
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.config import Settings
from app.db.models.recruitment import Base, WorkItem, InterviewLoopModel
from app.main import create_app
from app.schemas.recruitment import CandidateAuthorizationRequest
from app.services.mail_outbox import queue_mail, deliver
from app.services.mail_templates import MailBody
from app.utils.json_http import json_request


class GuardTests(unittest.TestCase):
    def test_rejects_unsafe_production_configuration(self):
        with self.assertRaises(ValidationError):
            Settings(_env_file=None, app_env="production", debug=True)
        with self.assertRaises(ValidationError):
            CandidateAuthorizationRequest(candidateId="candidate", smtp_server="untrusted.invalid")

    def test_real_app_validation_rate_and_size_guards(self):
        # No lifespan here. The smoke test exercises startup on a migrated, empty DB.
        client = TestClient(create_app())
        self.addCleanup(client.close)
        path = "/api/v1/auth/login"
        self.assertEqual(client.get("/api/v1/candidates").status_code, 401)
        self.assertEqual(client.get("/uploads/candidate-applications/test.pdf").status_code, 404)
        self.assertEqual(client.post(path, content=b"x" * 17000).status_code, 413)
        with patch("app.core.http_guard.HTTPGuard.admit", autospec=True,
                   side_effect=[True, False]):
            response = client.post(path, json={"password": "private-marker"})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn("private-marker", response.text)
            self.assertEqual(response.json()["requestId"], response.headers["x-request-id"])
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(client.post(path, json={}).status_code, 429)
        from app.core.http_guard import HTTPGuard
        guard = HTTPGuard(None, None)
        with patch("app.core.http_guard.time.monotonic", return_value=61):
            for _ in range(15):
                self.assertTrue(guard.admit("one", path))
            self.assertFalse(guard.admit("one", path))
            self.assertTrue(guard.admit("two", path))

    def test_malformed_score_is_not_a_rejection(self):
        from ai.providers.candidate_evaluation import _normalize_result
        for value in (-1, "missing 0 / 100", False, 101, float("nan")):
            with self.assertRaises(ValueError):
                _normalize_result({"ats_score": value})

    def test_provider_circuit_and_quota(self):
        from ai.providers.candidate_evaluation import ProviderBudget, OpenRouterError
        budget = ProviderBudget(2)
        budget.admit()
        budget.admit()
        with self.assertRaises(OpenRouterError):
            budget.admit()
        budget = ProviderBudget()
        for _ in range(8):
            budget.result(True)
        with self.assertRaises(OpenRouterError):
            budget.admit()

    def test_provider_size_guard(self):
        with patch("app.utils.json_http.urlopen", return_value=io.BytesIO(b"x" * 2000001)):
            with self.assertRaisesRegex(RuntimeError, "too large"):
                json_request("GET", "https://example.invalid/")


class MailQueueTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        self.addAsyncCleanup(self.engine.dispose)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with AsyncSession(self.engine) as db:
            db.add(InterviewLoopModel(candidate_id="one", sessions=[], day="2030-01-01",
                                      booked=True, version=2))
            self.key = queue_mail(db, "timeline", "test@example.org", candidate="one", version=2,
                                  subject="Test", body=MailBody("private-marker", "html", "timeline"))
            await db.commit()

    async def test_encrypted_and_only_once(self):
        async with AsyncSession(self.engine) as db:
            self.assertNotIn("private-marker", str((await db.get(WorkItem, self.key)).payload))
        with patch("app.services.recruiter_notifications.send_message") as smtp:
            self.assertTrue(await deliver(self.engine, self.key))
            self.assertFalse(await deliver(self.engine, self.key))
            smtp.assert_called_once()

    async def test_cancelled_invitation_skipped_on_restart(self):
        async with AsyncSession(self.engine) as db:
            (await db.get(InterviewLoopModel, "one")).booked = False
            await db.commit()
        with patch("app.services.recruiter_notifications.send_message") as smtp:
            self.assertFalse(await deliver(self.engine, self.key))
            smtp.assert_not_called()

    async def test_process_interrupted_during_send_never_replays(self):
        with patch("app.services.mail_outbox._send", side_effect=asyncio.CancelledError):
            with self.assertRaises(asyncio.CancelledError):
                await deliver(self.engine, self.key)
        self.assertFalse(await deliver(self.engine, self.key))
        async with AsyncSession(self.engine) as db:
            self.assertEqual((await db.get(WorkItem, self.key)).kind, "mail_sending")
