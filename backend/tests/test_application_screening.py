import json
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from ai.models.recruitment import CandidateApplicationPayload, CandidateEvaluationResult
from app.api.v1.candidates.router import delete_candidate
from app.api.v1.jobs.router import _parse_education_entries, get_public_job
from app.core import queue
from app.db.base import Base
from app.db.models.recruitment import ApplicationDecisionNoticeModel, CandidateModel, JobPostingModel
from app.services import application_decisions as decisions


class EducationParsingTests(unittest.TestCase):
    def test_json_education_entries_keep_commas_in_institution_names(self):
        self.assertEqual(
            _parse_education_entries(json.dumps(["BSc - North, South University (2022)"])),
            ["BSc - North, South University (2022)"],
        )

    def test_legacy_comma_separated_education_remains_supported(self):
        self.assertEqual(
            _parse_education_entries("BSc - North University (2022), Diploma (2020)"),
            ["BSc - North University (2022)", "Diploma (2020)"],
        )


class CandidateScreeningQueueTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        database_path = Path(self.temp_dir.name) / "screening.db"
        self.engine = create_async_engine(f"sqlite+aiosqlite:///{database_path.as_posix()}")
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)

        async with self.sessions() as session:
            session.add(
                JobPostingModel(
                    id="job-1",
                    title="Backend Engineer",
                    location="Bengaluru",
                    work_type="Full-time",
                    required_ats=75,
                    jd_file_name="backend-engineer.pdf",
                    jd_text="Python APIs and database systems",
                    apply_slug="backend-engineer",
                    is_active=True,
                )
            )
            session.add_all(
                [
                    self._candidate("candidate-low"),
                    self._candidate("candidate-high"),
                ]
            )
            await session.commit()

    async def asyncTearDown(self):
        await self.engine.dispose()
        self.temp_dir.cleanup()

    async def test_application_role_includes_public_details_only(self):
        async with self.sessions() as session:
            role = await get_public_job("backend-engineer", session)
        self.assertEqual(role.location, "Bengaluru")
        self.assertEqual(role.workType, "Full-time")
        self.assertEqual(
            set(role.model_dump()),
            {"id", "title", "location", "workType", "jdFileName", "jdFileUrl", "applySlug"},
        )

    @staticmethod
    def _candidate(candidate_id: str) -> CandidateModel:
        return CandidateModel(
            id=candidate_id,
            job_id="job-1",
            pipeline_stage="Applied",
            applied_at=datetime.now(timezone.utc),
            stage_entered_at=datetime.now(timezone.utc),
            candidate_name="Test Candidate",
            job_role="Backend Engineer",
            ats_score=0,
            extracted_skills=[],
            certifications=[],
            achievements=[],
            experience="Not specified",
            suitability=0,
            status="processing",
            email=f"{candidate_id}@example.com",
        )

    @staticmethod
    def _payload() -> dict:
        return CandidateApplicationPayload(
            job_title="Backend Engineer",
            required_ats=50,
            jd_text="Python APIs and database systems",
            candidate_name="Test Candidate",
            email="candidate@example.com",
            resume_text="Python backend engineer with database experience.",
        ).model_dump()

    async def test_score_is_persisted_and_candidates_below_job_threshold_are_archived(self):
        results = [
            CandidateEvaluationResult(ats_score=60, suitability=65),
            CandidateEvaluationResult(ats_score=75, suitability=80),
        ]
        with (
            patch("app.core.queue.AsyncSessionLocal", self.sessions),
            patch(
                "app.core.queue.run_candidate_application_ai",
                new=AsyncMock(side_effect=results),
            ),
        ):
            await queue._process_candidate_application("candidate-low", self._payload())
            await queue._process_candidate_application("candidate-high", self._payload())

        async with self.sessions() as session:
            low = await session.get(CandidateModel, "candidate-low")
            high = await session.get(CandidateModel, "candidate-high")

        self.assertEqual((low.ats_score, low.pipeline_stage, low.status), (60, "Archived", "rejected"))
        self.assertEqual((high.ats_score, high.pipeline_stage, high.status), (75, "Applied", "pending"))

        async with self.sessions() as session:
            notices = list(await session.scalars(select(ApplicationDecisionNoticeModel)))
        self.assertEqual([notice.candidate_id for notice in notices], ["candidate-low"])
        self.assertEqual(notices[0].previous_stage, "Applied")

    async def test_low_ats_email_is_sent_once_even_after_reprocessing_and_deletion(self):
        with (
            patch("app.core.queue.AsyncSessionLocal", self.sessions),
            patch("app.core.queue.run_candidate_application_ai",
                  new=AsyncMock(return_value=CandidateEvaluationResult(ats_score=74, suitability=65))),
            patch.object(decisions, "time") as clock,
            patch.object(decisions.EmailService, "send_application_decision_email", return_value=True) as send,
        ):
            clock.time.return_value = 1000
            await queue._process_candidate_application("candidate-low", self._payload())
            await decisions.deliver_due_decisions(self.sessions)
            send.assert_not_called()
            clock.time.return_value += decisions.ARCHIVE_DELAY
            await decisions.deliver_due_decisions(self.sessions)
            send.assert_called_once_with(
                recipient_email="candidate-low@example.com", candidate_name="Test Candidate",
                job_title="Backend Engineer",
            )
            await queue._process_candidate_application("candidate-low", self._payload())
            async with self.sessions() as db:
                candidate = await db.get(CandidateModel, "candidate-low")
                self.assertEqual(candidate.status, "rejected")
                await delete_candidate("candidate-low", db)
            clock.time.return_value += 60
            await decisions.deliver_due_decisions(self.sessions)
            send.assert_called_once()

    async def test_job_closure_alone_does_not_queue_a_rejection(self):
        async with self.sessions() as session:
            job = await session.get(JobPostingModel, "job-1")
            job.is_active = False
            await session.commit()
        with (
            patch("app.core.queue.AsyncSessionLocal", self.sessions),
            patch("app.core.queue.run_candidate_application_ai",
                  new=AsyncMock(return_value=CandidateEvaluationResult(ats_score=90, suitability=80))),
        ):
            await queue._process_candidate_application("candidate-high", self._payload())
        async with self.sessions() as session:
            candidate = await session.get(CandidateModel, "candidate-high")
            self.assertEqual(candidate.pipeline_stage, "Archived")
            self.assertIsNone(await session.get(ApplicationDecisionNoticeModel, "candidate-high"))

    async def test_worker_failure_is_persisted_as_analysis_failed(self):
        with (
            patch("app.core.queue.AsyncSessionLocal", self.sessions),
            patch(
                "app.core.queue.run_candidate_application_ai",
                new=AsyncMock(side_effect=RuntimeError("provider unavailable")),
            ),
        ):
            await queue._process_candidate_application("candidate-low", self._payload())

        async with self.sessions() as session:
            candidate = await session.scalar(
                select(CandidateModel).where(CandidateModel.id == "candidate-low")
            )

        self.assertEqual(candidate.status, "analysis_failed")
        async with self.sessions() as db:
            self.assertIsNone(await db.get(ApplicationDecisionNoticeModel, "candidate-low"))
        self.assertEqual(candidate.ats_score, 0)

    async def test_unreadable_resume_is_not_sent_for_scoring(self):
        payload = self._payload()
        payload["resume_text"] = ""
        evaluator = AsyncMock()
        with (
            patch("app.core.queue.AsyncSessionLocal", self.sessions),
            patch("app.core.queue.run_candidate_application_ai", new=evaluator),
        ):
            await queue._process_candidate_application("candidate-low", payload)

        evaluator.assert_not_awaited()
        async with self.sessions() as session:
            candidate = await session.get(CandidateModel, "candidate-low")

        self.assertEqual(candidate.status, "analysis_failed")
        self.assertEqual(candidate.ats_score, 0)
