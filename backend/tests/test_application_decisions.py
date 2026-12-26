import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import AuthenticatedPrincipal, get_current_principal
from app.api.router import api_router
from app.db.base import Base
from app.db.models.recruitment import ApplicationDecisionNoticeModel, CandidateModel, WorkItem
from app.db.session import get_db_session
from app.services import application_decisions as decisions
from app.services.email_service import EmailService
from app.services.mail_outbox import deliver, hire_mail_key


class ApplicationDecisionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = (Path(folder.name) / "decisions.db").as_posix()
        engine = create_async_engine(f"sqlite+aiosqlite:///{path}")
        self.engine = engine
        self.addCleanup(lambda: asyncio.run(engine.dispose()))
        self.sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)

        async def setup():
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            async with self.sessions() as db:
                for key, stage, role in (
                    ("first", "Applied", "Product Designer"),
                    ("second", "Screen", "Backend Developer"),
                    ("legacy", "Archived", "Data Analyst"),
                    ("offer", "Offer", "Research & Development Engineer"),
                    ("hired", "Hired", "Engineer"),
                    ("missing", "Archived", "Manager"),
                ):
                    db.add(CandidateModel(
                        id=key, candidate_name="Maya Shah", job_role=role, pipeline_stage=stage,
                        email="missing@bulk.local" if key == "missing" else "maya@example.com",
                        status="pending", ats_score=85, experience="4 years", suitability=85,
                    ))
                await db.commit()
        asyncio.run(setup())

        async def get_db():
            async with self.sessions() as db:
                yield db
        app = FastAPI()
        app.include_router(api_router)
        app.dependency_overrides[get_db_session] = get_db
        app.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal("hr", "hr@example.com", "1")
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.smtp = self.enterContext(patch.object(EmailService, "_send", return_value=True))
        self.clock = self.enterContext(patch.object(decisions, "time"))
        self.clock.time.return_value = 1000
        self.root = "/api/v1/candidates/"

    def move(self, key, stage):
        result = self.client.patch(self.root + key + "/stage", json={"stage": stage})
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def deliver(self, seconds=0):
        self.clock.time.return_value += seconds
        asyncio.run(decisions.deliver_due_decisions(self.sessions))

    def test_record_acceptance_sends_one_personalized_email_per_application(self):
        self.assertEqual(self.move("offer", "Hired"), {"stage": "Hired", "hireEmail": "sent"})
        self.smtp.assert_called_once()
        message = self.smtp.call_args.args[0]
        self.assertEqual(str(message["To"]), "maya@example.com")
        self.assertIn("Congratulations", str(message["Subject"]))
        plain = message.get_body(preferencelist=("plain",)).get_content()
        html = message.get_body(preferencelist=("html",)).get_content()
        for content in (plain, html):
            self.assertIn("Maya Shah", content)
            self.assertIn("Congratulations", content)
            self.assertIn("accepting our offer", content)
        self.assertIn("Research & Development Engineer", plain)
        self.assertIn("Research &amp; Development Engineer", html)
        self.move("offer", "Hired")
        self.move("offer", "Offer")
        self.move("offer", "Hired")
        self.smtp.assert_called_once()

        async def check_receipt():
            async with self.sessions() as db:
                receipt = await db.get(WorkItem, hire_mail_key("offer"))
                self.assertEqual(receipt.kind, "mail_sent")
                self.assertEqual(receipt.payload, {})
        asyncio.run(check_receipt())

    def test_hire_survives_email_failure_without_automatic_replay(self):
        self.smtp.return_value = False
        self.assertEqual(self.move("offer", "Hired"), {"stage": "Hired", "hireEmail": "failed"})
        async def check_stage():
            async with self.sessions() as db:
                self.assertEqual((await db.get(CandidateModel, "offer")).pipeline_stage, "Hired")
        asyncio.run(check_stage())
        self.move("offer", "Hired")
        self.smtp.assert_called_once()

    def test_invalid_email_and_restoring_an_existing_hire_do_not_send(self):
        self.assertEqual(self.move("missing", "Hired")["hireEmail"], "invalid_address")
        self.move("hired", "Archived")
        self.move("hired", "Hired")
        self.move("offer", "Archived")
        self.move("offer", "Offer")
        self.smtp.assert_not_called()

    def test_rejected_stage_change_and_stale_queued_hire_do_not_send(self):
        response = self.client.patch(self.root + "first/stage", json={"stage": "Hired"})
        self.assertEqual(response.status_code, 409)
        with patch("app.api.v1.candidates.router.deliver", return_value=False):
            self.move("offer", "Hired")
        self.move("offer", "Offer")
        self.assertFalse(asyncio.run(deliver(self.engine, hire_mail_key("offer"))))
        self.smtp.assert_not_called()

    def test_archive_undo_then_archive_and_delete_sends_once(self):
        self.move("second", "Archived")
        self.deliver(5)
        self.move("second", "Screen")
        self.deliver(30)
        self.smtp.assert_not_called()
        self.move("second", "Archived")
        self.move("second", "Archived")
        self.deliver(11)
        self.smtp.assert_called_once()
        message = self.smtp.call_args.args[0]
        self.assertEqual(str(message["To"]), "maya@example.com")
        self.assertIn("Backend Developer", str(message["Subject"]))
        self.assertIn("Hello Maya Shah", message.get_body(preferencelist=("plain",)).get_content())
        self.assertTrue(self.client.delete(self.root + "second").json()["deleted"])
        self.deliver(500)
        self.smtp.assert_called_once()

    def test_bulk_delete_covers_unnotified_archives_and_omits_hires_and_placeholders(self):
        self.move("hired", "Archived")
        self.move("first", "Archived")
        result = self.client.delete(self.root + "archive")
        self.assertEqual(result.json()["count"], 4)
        self.deliver(15)
        self.assertEqual(self.smtp.call_count, 2)
        self.assertEqual({str(c.args[0]["Subject"]) for c in self.smtp.call_args_list}, {
            "An update on your application for Product Designer",
            "An update on your application for Data Analyst",
        })
        self.assertEqual(self.client.delete(self.root + "archive").json()["count"], 0)
        self.deliver(60)
        self.assertEqual(self.smtp.call_count, 2)

    def test_deleted_application_survives_smtp_failure_then_clears_contact_data(self):
        self.smtp.side_effect = [False, True]
        self.assertTrue(self.client.delete(self.root + "legacy").json()["deleted"])
        self.deliver()
        self.deliver(30)
        self.smtp.assert_called_once()
        self.deliver(31)
        self.assertEqual(self.smtp.call_count, 2)

        async def check():
            async with self.sessions() as db:
                notice = await db.get(ApplicationDecisionNoticeModel, "legacy")
                self.assertEqual(notice.status, "sent")
                self.assertIsNone(notice.recipient)
                self.assertIsNone(notice.name)
                self.assertIsNone(notice.role)
                self.assertIsNone(await db.get(CandidateModel, "legacy"))
        asyncio.run(check())
