import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.services.mail_templates import (
    application_decision_email,
    assignment_email,
    safe_url,
    screening_access_email,
    screening_submission_email,
    timeline_email,
)


class MailTemplateTests(unittest.TestCase):
    def test_application_decision_names_role_and_escapes_html(self):
        body = application_decision_email("Maya <Shah>", "Research & Development")
        self.assertIn("Hello Maya <Shah>", body.text)
        self.assertIn("Research & Development position", body.text)
        self.assertIn("Maya &lt;Shah&gt;", body.html)
        self.assertIn("Research &amp; Development", body.html)
        for content in (body.text, body.html):
            self.assertIn("move forward with another candidate", content)
            self.assertIn("Thank you for your interest", content)
            self.assertNotIn("Happy Hiring", content)

    def test_assignment_message_contains_html_text_and_inline_art(self):
        body = assignment_email(
            "Riya & Co",
            "Web Developer",
            {"Department": "Engineering"},
            "HR",
            "https://hireflow.example/role",
            "Review the assignment.",
            candidate=("Taylor Candidate", "taylor@example.com"),
        )

        message = body.message("mail@example.com", "recruiter@example.com", "Assignment")
        parts = list(message.walk())
        html = next(part.get_content() for part in parts if part.get_content_type() == "text/html")

        self.assertIn("Riya &amp; Co", html)
        self.assertIn("Assigned candidate", html)
        self.assertIn("cid:assignment@hireflow", html)
        self.assertIn("cid:footer@hireflow", html)
        self.assertEqual(sum(part.get_content_type() == "image/jpeg" for part in parts), 2)
        self.assertTrue(any(part.get_content_type() == "text/plain" for part in parts))

    def test_timeline_message_uses_branded_schedule_template(self):
        body = timeline_email(
            "Taylor Candidate",
            "Taylor Candidate",
            "Web Developer",
            "Interview timeline updated",
            "Your interview schedule has been updated.",
            "2026-12-10",
            "12:30 PM Asia/Kolkata",
            [("Session 1", "12:30 PM – 01:15 PM · HR", "Upcoming")],
            "https://hireflow.example/interviews",
        )

        self.assertIn("Interview schedule", body.html)
        self.assertIn("Session 1", body.html)
        self.assertIn("Upcoming", body.html)
        self.assertIn("Interview timeline updated", body.text)

    def test_screening_invite_lists_assigned_tests_and_congratulates_candidate(self):
        body = screening_access_email(
            "Taylor Candidate",
            "Backend Engineer",
            "taylor@example.com",
            "https://hireflow.example/setup",
            [("Aptitude & reasoning", 25), ("Problem-solving coding", 3)],
            setup_required=True,
        )

        self.assertIn("Congratulations", body.html)
        self.assertIn("Aptitude &amp; reasoning", body.html)
        self.assertIn("25 questions", body.text)
        self.assertIn("Problem-solving coding", body.text)
        self.assertIn("Set up candidate account", body.html)

    def test_screening_submission_email_only_confirms_evaluation(self):
        body = screening_submission_email("Taylor Candidate", "Backend Engineer")

        self.assertIn("submitted and sent for evaluation", body.html)
        self.assertIn("recruiters will contact you if you meet the requirements", body.text)
        self.assertNotIn("score", body.html.lower())
        self.assertNotIn("analysis", body.html.lower())

    def test_private_http_portals_are_allowed_only_in_development(self):
        with patch("app.services.mail_templates.get_settings", return_value=SimpleNamespace(app_env="development")):
            self.assertEqual(safe_url("http://192.168.1.20:5173"), "http://192.168.1.20:5173")

        with patch("app.services.mail_templates.get_settings", return_value=SimpleNamespace(app_env="production")):
            with self.assertRaises(ValueError):
                safe_url("http://192.168.1.20:5173")

    def test_public_http_destination_is_rejected(self):
        with patch("app.services.mail_templates.get_settings", return_value=SimpleNamespace(app_env="development")):
            with self.assertRaises(ValueError):
                safe_url("http://hireflow.example")


if __name__ == "__main__":
    unittest.main()
