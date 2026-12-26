from datetime import datetime, timedelta
from types import SimpleNamespace
import unittest

from pydantic import ValidationError

from app.api.v1.candidates.router import _to_response_item
from app.schemas.interviews import InterviewMeetingItem
from app.schemas.recruitment import Candidate, CandidateListResponse
from app.services.meeting_scheduler_service import (
    _booked_loop_calendar_items,
    list_meetings,
)


class CandidateBadgeTests(unittest.TestCase):
    def test_candidate_badges_include_skills_and_certifications_once(self) -> None:
        candidate = SimpleNamespace(
            id="candidate-1",
            candidate_name="Test Candidate",
            job_role="Engineer",
            ats_score=90,
            extracted_skills=["Python", "SQL"],
            certifications=["AWS", " python "],
            achievements=[],
            experience="5 years",
            suitability=90,
            status="pending",
            pipeline_stage="Applied",
            gender=None,
            authorization_status="pending",
            email="candidate@example.com",
            phone=None,
            location=None,
            education=None,
            languages=None,
            professional_summary=None,
            projects=None,
            zoom_link=None,
            linkedin_url=None,
            github_url=None,
            portfolio_url=None,
            current_company=None,
            profile_photo_url=None,
            resume_file_url=None,
        )

        self.assertEqual(_to_response_item(candidate)["badges"], ["Python", "SQL", "AWS"])

    def test_candidate_list_response_accepts_reserved_synthetic_email(self) -> None:
        candidate = SimpleNamespace(
            id="synthetic-1",
            candidate_name="Synthetic Candidate",
            job_role="Engineer",
            ats_score=90,
            extracted_skills=[],
            certifications=[],
            achievements=[],
            experience="5 years",
            suitability=90,
            status="pending",
            pipeline_stage="Applied",
            gender=None,
            authorization_status="pending",
            email="synthetic-01@candidates.example.invalid",
            phone=None,
            location=None,
            education=None,
            languages=None,
            professional_summary=None,
            projects=None,
            zoom_link=None,
            linkedin_url=None,
            github_url=None,
            portfolio_url=None,
            current_company=None,
            profile_photo_url=None,
            resume_file_url=None,
        )

        response = CandidateListResponse(items=[_to_response_item(candidate)])

        self.assertEqual(response.items[0].email, candidate.email)
        with self.assertRaises(ValidationError):
            Candidate(**_to_response_item(candidate))


class BookedLoopCalendarTests(unittest.TestCase):
    def test_booked_loop_sessions_are_calendar_events_in_utc(self) -> None:
        loop = SimpleNamespace(
            candidate_id="candidate-1",
            day="2030-01-03",
            sessions=[{"row": 0, "start": 4}, {"row": 1, "start": 8}],
        )
        candidate = SimpleNamespace(
            id="candidate-1",
            candidate_name="Test Candidate",
            job_role="Engineer",
            email="candidate@example.com",
        )

        items = _booked_loop_calendar_items(loop, candidate)

        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["title"], "Onsite session 1")
        self.assertEqual(items[0]["timezone"], "Asia/Kolkata")
        self.assertEqual(items[0]["startAt"], "2030-01-03T04:30:00Z")
        self.assertEqual(items[0]["endAt"], "2030-01-03T05:15:00Z")
        InterviewMeetingItem(**items[0])
        self.assertEqual(
            datetime.fromisoformat(items[1]["endAt"].replace("Z", "+00:00"))
            - datetime.fromisoformat(items[1]["startAt"].replace("Z", "+00:00")),
            timedelta(minutes=45),
        )


class _ScalarRows:
    def __init__(self, rows):
        self.rows = rows

    def __iter__(self):
        return iter(self.rows)


class _CalendarDatabase:
    def __init__(self, loops):
        self.loops = loops

    async def scalars(self, _statement):
        return _ScalarRows([])

    async def execute(self, _statement):
        return SimpleNamespace(all=lambda: self.loops)


class CalendarListTests(unittest.IsolatedAsyncioTestCase):
    async def test_calendar_list_includes_booked_loop_sessions(self) -> None:
        loop = SimpleNamespace(
            candidate_id="candidate-1",
            day="2030-01-03",
            sessions=[{"row": 0, "start": 4}],
        )
        candidate = SimpleNamespace(
            id="candidate-1",
            candidate_name="Test Candidate",
            job_role="Engineer",
            email="candidate@example.com",
        )

        items = await list_meetings(_CalendarDatabase([(loop, candidate)]))

        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["candidateId"], "candidate-1")
        self.assertEqual(items[0]["title"], "Onsite session 1")


if __name__ == "__main__":
    unittest.main()
