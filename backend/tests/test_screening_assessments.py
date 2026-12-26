import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import AuthenticatedPrincipal, get_current_principal
from app.api.router import api_router
from app.db.base import Base
from app.db.models.recruitment import (
    CandidateModel,
    CandidateScreeningAssessmentModel,
    CandidateSetupModel,
    JobPostingModel,
)
from app.db.session import get_db_session


class ScreeningAssessmentTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        database_path = Path(self.folder.name) / "screening-assessment.db"
        self.engine = create_async_engine(f"sqlite+aiosqlite:///{database_path.as_posix()}")
        self.addCleanup(lambda: asyncio.run(self.engine.dispose()))
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)

        async def create_tables():
            async with self.engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)

        asyncio.run(create_tables())

        async def get_db():
            async with self.sessions() as session:
                yield session

        self.principal = AuthenticatedPrincipal("hr", "admin@example.com", "admin")
        self.app = FastAPI()
        self.app.include_router(api_router)
        self.app.dependency_overrides[get_db_session] = get_db
        self.app.dependency_overrides[get_current_principal] = lambda: self.principal
        self.client = TestClient(self.app)

        upload = patch("app.api.v1.jobs.router._try_upload_bytes", return_value=None)
        upload.start()
        self.addCleanup(upload.stop)
        extract_text = patch(
            "app.api.v1.jobs.router.extract_text_from_uploaded_document",
            return_value="Python services, APIs, and data reasoning.",
        )
        extract_text.start()
        self.addCleanup(extract_text.stop)
        access_email = patch(
            "app.services.mail_outbox.EmailService.send_screening_access_email",
            return_value=True,
        )
        self.access_email = access_email.start()
        self.addCleanup(access_email.stop)
        submission_email = patch(
            "app.services.mail_outbox.EmailService.send_screening_submission_email",
            return_value=True,
        )
        self.submission_email = submission_email.start()
        self.addCleanup(submission_email.stop)
        self.addCleanup(self.client.close)

        def generate(title, description, kind, **kwargs):
            return [
                {
                    "id": f"{kind}-{index:02}",
                    "prompt": f"Select the answer for question {index}.",
                    "options": ["A", "B", "C", "D"],
                    "correct_index": 2,
                    "explanation": "C follows from the supplied information.",
                }
                for index in range(1, 26)
            ]

        provider = patch("app.api.v1.jobs.router.generate_screening_questions", new=AsyncMock(side_effect=generate))
        self.generate = provider.start()
        self.addCleanup(provider.stop)
        response = self.client.post(
            "/api/v1/jobs",
            data={
                "title": "Backend Engineer",
                "requiredAts": "80",
                "assessmentPlan": '["aptitude"]',
            },
            files={"jdFile": ("job.pdf", b"%PDF-1.4", "application/pdf")},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.job = response.json()

        async def add_candidates():
            async with self.sessions() as session:
                session.add_all(
                    [
                        self._candidate("eligible", 90),
                        self._candidate("below-threshold", 79),
                    ]
                )
                await session.commit()

        asyncio.run(add_candidates())

    def _candidate(self, candidate_id: str, ats_score: int) -> CandidateModel:
        return CandidateModel(
            id=candidate_id,
            job_id=self.job["id"],
            pipeline_stage="Applied",
            candidate_name=f"Candidate {candidate_id}",
            job_role="Backend Engineer",
            ats_score=ats_score,
            extracted_skills=[],
            certifications=[],
            achievements=[],
            experience="3 years",
            suitability=ats_score,
            status="pending",
            email=f"{candidate_id}@example.com",
            authorization_status="pending",
        )

    def test_screening_transition_gates_by_ats_and_sends_ordered_access_email(self):
        denied = self.client.patch(
            "/api/v1/candidates/below-threshold/stage", json={"stage": "Screen"}
        )
        self.assertEqual(denied.status_code, 409)
        self.assertIn("80%", denied.json()["detail"])
        self.access_email.assert_not_called()

        allowed = self.client.patch(
            "/api/v1/candidates/eligible/stage", json={"stage": "Screen"}
        )
        self.assertEqual(allowed.status_code, 200, allowed.text)
        self.access_email.assert_called_once()
        self.assertEqual(
            self.access_email.call_args.kwargs["tests"],
            [("Aptitude & reasoning", 25)],
        )
        self.assertTrue(self.access_email.call_args.kwargs["setup_url"].find("setup-candidate=") > 0)

        async def load_records():
            async with self.sessions() as session:
                candidate = await session.get(CandidateModel, "eligible")
                invite = await session.get(CandidateSetupModel, "eligible@example.com")
                return candidate, invite

        candidate, invite = asyncio.run(load_records())
        self.assertEqual(candidate.pipeline_stage, "Screen")
        self.assertEqual(candidate.authorization_status, "credentials_sent")
        self.assertIsNotNone(invite)

    def test_candidate_questions_are_private_and_completion_is_saved_for_debrief(self):
        moved = self.client.patch(
            "/api/v1/candidates/eligible/stage", json={"stage": "Screen"}
        )
        self.assertEqual(moved.status_code, 200, moved.text)
        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")

        initial = self.client.get("/api/v1/screening/candidate/eligible")
        self.assertEqual(initial.status_code, 200, initial.text)
        self.assertEqual(initial.json()["plan"][0]["questionCount"], 25)

        started = self.client.post("/api/v1/screening/candidate/eligible/start")
        self.assertEqual(started.status_code, 200, started.text)
        questions = started.json()["sections"][0]["questions"]
        self.generate.assert_awaited_once()


        self.assertEqual(started.status_code, 200, started.text)
        self.assertEqual(started.json()["status"], "ready")
        self.assertNotIn("correct_index", started.text)
        self.assertNotIn("explanation", started.text)
        ready = self.client.get("/api/v1/screening/candidate/eligible")
        self.assertEqual(ready.status_code, 200, ready.text)
        self.assertEqual(ready.json()["status"], "ready")

        answers = [
            {"questionId": question["id"], "choiceIndex": 2}
            for question in questions
        ]
        with patch(
            "app.api.v1.screening.summarize_assessment",
            new=AsyncMock(
                return_value={
                    "summary": "The candidate answered the assessment consistently.",
                    "strengths": ["Strong accuracy across the reasoning questions."],
                    "areas_to_improve": [],
                }
            ),
        ):
            submitted = self.client.post(
                "/api/v1/screening/candidate/eligible/submit",
                json={
                    "answers": answers,
                    "proctorSignals": [
                        {
                            "type": "noise",
                            "occurredAt": "2026-12-06T12:00:00Z",
                            "message": "High ambient audio level.",
                        },
                        {
                            "type": "tab_switch",
                            "occurredAt": "2026-12-06T12:01:00Z",
                            "message": "The test page was moved out of view.",
                        },
                        {
                            "type": "fullscreen_exit",
                            "occurredAt": "2026-12-06T12:02:00Z",
                            "message": "Fullscreen mode was exited.",
                        },
                    ],
                },
            )

        self.assertEqual(submitted.status_code, 200, submitted.text)
        self.assertEqual(submitted.json()["status"], "submitted")
        self.assertIsNone(submitted.json()["scorecard"])
        self.assertIsNone(submitted.json()["analysis"])
        self.assertEqual(submitted.json()["sections"], [])
        self.assertEqual(submitted.json()["plan"], [])
        self.assertEqual(submitted.json()["proctorSignals"], [])
        self.submission_email.assert_called_once()

        candidate_status = self.client.get("/api/v1/screening/candidate/eligible")
        self.assertEqual(candidate_status.json()["status"], "submitted")
        self.assertIsNone(candidate_status.json()["scorecard"])
        self.assertIsNone(candidate_status.json()["analysis"])

        self.principal = AuthenticatedPrincipal("hr", "admin@example.com", "admin")
        scorecard = self.client.get("/api/v1/screening/candidates/eligible/scorecard")
        self.assertEqual(scorecard.status_code, 200, scorecard.text)
        self.assertEqual(scorecard.json()["status"], "completed")
        self.assertEqual(scorecard.json()["analysis"]["strengths"][0], "Strong accuracy across the reasoning questions.")
        self.assertEqual(
            {signal["type"] for signal in scorecard.json()["proctorSignals"]},
            {"noise", "tab_switch", "fullscreen_exit"},
        )

        moved_to_interview = self.client.patch(
            "/api/v1/candidates/eligible/stage", json={"stage": "Interview"}
        )
        self.assertEqual(moved_to_interview.status_code, 200, moved_to_interview.text)

        async def load_assessment():
            async with self.sessions() as session:
                return await session.get(
                    CandidateScreeningAssessmentModel,
                    ("eligible", self.job["id"]),
                )

        assessment = asyncio.run(load_assessment())
        self.assertEqual(assessment.status, "completed")
        self.assertEqual(assessment.scorecard["overallPercentage"], 100)
        self.assertEqual(
            {signal["type"] for signal in assessment.proctor_signals},
            {"noise", "tab_switch", "fullscreen_exit"},
        )

    def test_job_coding_questions_are_shared_and_shuffled_for_each_candidate(self):
        coding_questions = [
            {
                "id": f"coding-{index:02}",
                "title": f"Problem {index}",
                "prompt": f"Solve problem {index} using code.",
                "starter_code": "",
                "test_cases": [
                    {"input": "1", "output": "1"},
                    {"input": "2", "output": "2"},
                ],
                "rubric": "Correctness and edge cases.",
            }
            for index in range(1, 4)
        ]
        with patch(
            "app.api.v1.jobs.router.generate_screening_questions",
            new=AsyncMock(return_value=coding_questions),
        ) as generate_questions:
            response = self.client.post(
                "/api/v1/jobs",
                data={
                    "title": "Shared Coding Role",
                    "requiredAts": "80",
                    "assessmentPlan": '["coding"]',
                },
                files={"jdFile": ("coding.pdf", b"%PDF-1.4", "application/pdf")},
            )
        self.assertEqual(response.status_code, 200, response.text)
        job = response.json()
        generate_questions.assert_awaited_once()

        question_response = self.client.get(
            f"/api/v1/jobs/{job['id']}/coding-questions"
        )
        self.assertEqual(question_response.status_code, 200, question_response.text)
        self.assertEqual(question_response.json()["questions"], coding_questions)
        self.assertFalse(question_response.json()["locked"])

        regenerated_questions = [
            {**question, "prompt": "New " + question["prompt"], "title": f"Updated {question['title']}"}
            for question in coding_questions
        ]
        with patch(
            "app.api.v1.jobs.router.generate_screening_questions",
            new=AsyncMock(return_value=regenerated_questions),
        ) as regenerate_questions:
            regenerated = self.client.post(
                f"/api/v1/jobs/{job['id']}/coding-questions/regenerate"
            )
        self.assertEqual(regenerated.status_code, 200, regenerated.text)
        self.assertEqual(regenerated.json()["questions"], coding_questions)
        options = regenerated.json()["alternatives"]
        self.assertEqual([q["title"] for q in options], [q["title"] for q in regenerated_questions])
        url = f"/api/v1/jobs/{job['id']}/coding-questions"
        selection = [coding_questions[0], options[1], options[2]]
        choice = {"ids": [q["id"] for q in selection], "version": regenerated.json()["version"]}
        for invalid in ([], ["foreign"], ["coding-01", "coding-01"], choice["ids"] + ["coding-02"]):
            self.assertEqual(self.client.put(url, json={**choice, "ids": invalid}).status_code, 422)
        saved = self.client.put(url, json=choice)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["questions"], selection)
        self.assertEqual(self.client.put(url, json=choice).status_code, 409)
        regenerate_questions.assert_awaited_once()

        candidates = [
            self._candidate("coding-one", 90),
            self._candidate("coding-two", 91),
        ]
        for candidate in candidates:
            candidate.job_id = job["id"]
            candidate.job_role = job["title"]
            candidate.status = "selected"
            candidate.pipeline_stage = "Screen"
            candidate.authorization_status = "authorized"

        async def add_coding_candidates():
            async with self.sessions() as session:
                session.add_all(candidates)
                await session.commit()

        asyncio.run(add_coding_candidates())
        self.principal = AuthenticatedPrincipal(
            "candidate", "coding-one@example.com", "coding-one"
        )

        timed = self.client.post("/api/v1/interviews/round-questions", json={
            "jobId": job["id"], "candidateId": "coding-one", "roundName": "Coding Round",
        })
        self.assertEqual(timed.status_code, 200, timed.text)
        self.assertTrue(timed.json()["codingTicket"])
        self.assertGreater(timed.json()["remainingSeconds"], 0)
        with patch("app.api.v1.coding.router.evaluate_submission", new=AsyncMock(return_value={"passed":1})):
            response = self.client.post("/api/v1/coding/evaluate", json={
                "type":"coding", "code":"print(1)", "language":"python", "test_cases":[{"input":""}]})
            self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual({q["id"] for q in timed.json()["questions"]}, set(choice["ids"]))
        self.assertNotIn("rubric", timed.text)
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.put(url, json=choice).status_code, 403)

        def reverse(items):
            items.reverse()

        def rotate(items):
            items.append(items.pop(0))

        shuffle_order = iter((reverse, rotate))

        def shuffle(items):
            next(shuffle_order)(items)

        with patch(
            "app.api.v1.screening.random.shuffle",
            side_effect=shuffle,
        ):
            first_started = self.client.post(
                "/api/v1/screening/candidate/coding-one/start"
            )
            self.assertEqual(first_started.status_code, 200, first_started.text)
            first_assessment = self.client.get(
                "/api/v1/screening/candidate/coding-one"
            )
            self.assertEqual(first_assessment.status_code, 200)

            self.principal = AuthenticatedPrincipal(
                "candidate", "coding-two@example.com", "coding-two"
            )
            second_started = self.client.post(
                "/api/v1/screening/candidate/coding-two/start"
            )
            self.assertEqual(second_started.status_code, 200, second_started.text)
            second_assessment = self.client.get(
                "/api/v1/screening/candidate/coding-two"
            )
            self.assertEqual(second_assessment.status_code, 200)

        first_questions = first_assessment.json()["sections"][0]["questions"]
        second_questions = second_assessment.json()["sections"][0]["questions"]
        self.assertEqual(
            {question["id"] for question in first_questions},
            {question["id"] for question in second_questions},
        )
        self.assertNotEqual(
            [question["id"] for question in first_questions],
            [question["id"] for question in second_questions],
        )
        self.assertEqual(
            {question["title"] for question in first_questions},
            {question["title"] for question in selection},
        )

        self.principal = AuthenticatedPrincipal("hr", "admin@example.com", "admin")
        locked = self.client.get(
            f"/api/v1/jobs/{job['id']}/coding-questions"
        )
        self.assertTrue(locked.json()["locked"])
        self.assertEqual(self.client.put(url, json={**choice, "version": locked.json()["version"]}).status_code, 409)
        regenerate = self.client.post(
            f"/api/v1/jobs/{job['id']}/coding-questions/regenerate"
        )
        self.assertEqual(regenerate.status_code, 409, regenerate.text)

    def test_submit_returns_processing_state_while_background_evaluation_runs(self):
        moved = self.client.patch(
            "/api/v1/candidates/eligible/stage", json={"stage": "Screen"}
        )
        self.assertEqual(moved.status_code, 200, moved.text)
        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
        started = self.client.post("/api/v1/screening/candidate/eligible/start")
        self.assertEqual(started.status_code, 200, started.text)
        questions = started.json()["sections"][0]["questions"]
        self.generate.assert_awaited_once()


        payload = {
            "answers": [
                {"questionId": question["id"], "choiceIndex": 1}
                for question in questions
            ],
            "proctorSignals": [],
        }
        with patch(
            "app.api.v1.screening._run_assessment_evaluation",
            new=AsyncMock(),
        ):
            submitted = self.client.post(
                "/api/v1/screening/candidate/eligible/submit",
                json=payload,
            )

        self.assertEqual(submitted.status_code, 200, submitted.text)
        self.assertEqual(submitted.json()["status"], "submitted")
        self.assertIsNone(submitted.json()["scorecard"])
        self.submission_email.assert_called_once()

        with patch(
            "app.api.v1.screening._run_assessment_evaluation",
            new=AsyncMock(),
        ):
            candidate_status = self.client.get("/api/v1/screening/candidate/eligible")
            self.assertEqual(candidate_status.json()["status"], "submitted")
            self.assertIsNone(candidate_status.json()["scorecard"])
            self.assertEqual(candidate_status.json()["proctorSignals"], [])

            self.principal = AuthenticatedPrincipal("hr", "admin@example.com", "admin")
            hr_status = self.client.get("/api/v1/screening/candidates/eligible/scorecard")
        self.assertEqual(hr_status.status_code, 200, hr_status.text)
        self.assertEqual(hr_status.json()["status"], "evaluating")
        self.assertIsNone(hr_status.json()["scorecard"])

        from ai.providers.candidate_evaluation import OpenRouterError
        from app.api.v1 import screening

        with patch(
            "app.api.v1.screening.summarize_assessment",
            new=AsyncMock(side_effect=OpenRouterError("Provider unavailable")),
        ):
            asyncio.run(
                screening._run_assessment_evaluation(
                    "eligible",
                    self.job["id"],
                    self.sessions,
                )
            )

        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
        failed_status = self.client.get("/api/v1/screening/candidate/eligible")
        self.assertEqual(failed_status.json()["status"], "submitted")
        self.assertIsNone(failed_status.json()["evaluationError"])
        self.assertIsNone(failed_status.json()["analysis"])
        failures = "/api/v1/screening/failed-evaluations"
        retry_url = "/api/v1/screening/candidates/eligible/scorecard/retry"
        self.assertEqual(self.client.get(failures).status_code, 403)
        self.assertEqual(self.client.post(retry_url).status_code, 403)

        self.principal = AuthenticatedPrincipal("hr", "admin@example.com", "admin")
        failed_scorecard = self.client.get("/api/v1/screening/candidates/eligible/scorecard")
        self.assertEqual(failed_scorecard.status_code, 200, failed_scorecard.text)
        self.assertEqual(failed_scorecard.json()["status"], "failed")
        self.assertIn("Provider unavailable", failed_scorecard.json()["evaluationError"])
        self.assertEqual(self.client.get(failures).json(), ["eligible"])
        self.assertEqual(self.client.post(retry_url.replace("eligible", "below-threshold")).status_code, 404)

        with patch(
            "app.api.v1.screening.summarize_assessment",
            new=AsyncMock(
                return_value={
                    "summary": "The candidate completed the screening assessment.",
                    "strengths": ["Accurate answers across the assessment."],
                    "areas_to_improve": [],
                }
            ),
        ):
            retry = self.client.post(
                "/api/v1/screening/candidates/eligible/scorecard/retry"
            )
        self.assertEqual(retry.status_code, 200, retry.text)
        self.assertEqual(retry.json()["status"], "evaluating")
        completed = self.client.get(
            "/api/v1/screening/candidates/eligible/scorecard"
        )
        self.assertEqual(completed.status_code, 200, completed.text)
        self.assertEqual(completed.json()["status"], "completed")
        self.assertIsNone(completed.json()["evaluationError"])
        self.assertEqual(self.client.get(failures).json(), [])
        self.generate.assert_awaited_once()
        self.submission_email.assert_called_once()

        retry_completed = self.client.post(
            "/api/v1/screening/candidates/eligible/scorecard/retry"
        )
        self.assertEqual(retry_completed.status_code, 409)

    def test_generation_failure_does_not_publish_partial_job(self):
        def create():
            return self.client.post(
                "/api/v1/jobs", data={"title": "New role", "requiredAts": "80", "assessmentPlan": '["aptitude","verbal"]'},
                files={"jdFile": ("job.pdf", b"%PDF-1.4", "application/pdf")},
            )

        with patch("app.api.v1.jobs.router.generate_screening_questions", new=AsyncMock(side_effect=RuntimeError("offline"))):
            self.assertEqual(create().status_code, 502)
        self.assertEqual(len(self.client.get("/api/v1/jobs").json()["items"]), 1)
        response = create()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.generate.await_count, 3)
        self.assertNotIn("correct_index", response.text)
        self.assertNotIn("question_bank", response.text)

    def test_only_admin_can_prepare_missing_sections_on_existing_jobs(self):
        async def make_legacy():
            async with self.sessions() as session:
                job = await session.get(JobPostingModel, self.job["id"])
                job.assessment_plan = ["aptitude", "verbal"]
                candidate = await session.get(CandidateModel, "eligible")
                candidate.pipeline_stage = "Screen"
                candidate.authorization_status = "authorized"
                await session.commit()

        asyncio.run(make_legacy())
        admin = self.principal
        prepare = f"/api/v1/jobs/{self.job['id']}/questions/prepare"
        start = "/api/v1/screening/candidate/eligible/start"
        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
        self.assertEqual(self.client.post(prepare).status_code, 403)
        self.assertEqual(self.client.post(start).status_code, 409)
        self.generate.assert_awaited_once()
        self.principal = admin
        prepared = self.client.post(prepare)
        self.assertEqual(prepared.status_code, 200, prepared.text)
        self.assertFalse(prepared.json()["locked"])
        self.assertEqual(prepared.json()["missing"], [])
        self.assertEqual(self.client.post(prepare).status_code, 200)
        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
        started = self.client.post(start)
        self.assertEqual(started.status_code, 200, started.text)
        sections = started.json()["sections"]
        self.assertEqual([s["type"] for s in sections], ["aptitude", "verbal"])
        self.assertEqual(self.client.post(start).json()["sections"], sections)
        self.assertEqual(self.generate.await_count, 2)

    def test_timed_round_reuses_saved_questions_and_grades_privately(self):
        self.client.patch("/api/v1/candidates/eligible/stage", json={"stage": "Screen"})
        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
        url = "/api/v1/interviews/round-questions"
        payload = {"candidateId": "eligible", "jobId": self.job["id"], "roundName": "Aptitude Round"}
        for invalid in ({"candidateId": "below-threshold"}, {"jobId": "other"}):
            self.assertEqual(self.client.post(url, json={**payload, **invalid}).status_code, 403)
        response = self.client.post(url, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("correct_index", response.text)
        self.assertNotIn("explanation", response.text)
        original = response.json()
        resumed = self.client.post(url, json=payload).json()
        self.assertLessEqual(resumed.pop("remainingSeconds"), original.pop("remainingSeconds"))
        self.assertEqual(original, resumed)
        self.assertEqual(len(response.json()["questions"]), 25)
        score = self.client.post("/api/v1/interviews/round-scores", json={
            **payload, "roundIndex": 0, "answers": [2] * 5 + [1] * 20, "percentage": 100,
        })
        self.assertEqual(score.status_code, 200, score.text)
        self.assertEqual(score.json()["percentage"], 20)
        self.generate.assert_awaited_once()

    def test_role_edits_reuse_saved_sets_and_reject_changes_after_start(self):
        url = f"/api/v1/jobs/{self.job['id']}"
        fields = {"title": "Backend Engineer", "requiredAts": "80"}
        response = self.client.put(url, data={**fields, "assessmentPlan": '["verbal", "aptitude"]'})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["interviewRounds"], [{"name": "Verbal Round"}, {"name": "Aptitude Round"}])
        self.assertEqual(self.generate.await_count, 2)
        self.assertEqual(self.generate.await_args.args[2], "verbal")
        self.client.patch("/api/v1/candidates/eligible/stage", json={"stage": "Screen"})
        admin = self.principal
        self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
        started = self.client.post("/api/v1/screening/candidate/eligible/start")
        self.assertEqual(started.status_code, 200, started.text)
        self.assertEqual([s["type"] for s in started.json()["sections"]], ["verbal", "aptitude"])
        self.principal = admin
        self.assertEqual(self.client.put(url, data={**fields, "assessmentPlan": '["aptitude"]'}).status_code, 409)
        self.assertEqual(self.client.put(url, data={**fields, "location": "Chennai"}).status_code, 200)
        self.assertEqual(self.generate.await_count, 2)

    def test_first_candidate_start_wins_against_slow_admin_edit(self):
        url = f"/api/v1/jobs/{self.job['id']}"
        self.client.patch("/api/v1/candidates/eligible/stage", json={"stage": "Screen"})
        admin = self.principal

        async def generate_during_start(*args, **kwargs):
            self.principal = AuthenticatedPrincipal("candidate", "eligible@example.com", "eligible")
            try:
                response = await asyncio.to_thread(self.client.post, "/api/v1/screening/candidate/eligible/start")
                self.assertEqual(response.status_code, 200, response.text)
            finally:
                self.principal = admin
            return await self.generate(*args, **kwargs)

        with patch("app.api.v1.jobs.router.generate_screening_questions", new=generate_during_start):
            result = self.client.put(url, data={
                "title": "Backend Engineer", "requiredAts": "80", "assessmentPlan": '["aptitude","verbal"]',
            })
        self.assertEqual(result.status_code, 409, result.text)
        self.assertEqual(self.client.get("/api/v1/jobs").json()["items"][0]["assessmentPlan"], ["aptitude"])
        self.assertTrue(self.client.get(url + "/coding-questions").json()["locked"])
