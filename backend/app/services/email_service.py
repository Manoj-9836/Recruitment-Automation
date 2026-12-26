from __future__ import annotations

import ssl
import logging
import smtplib
from email.message import EmailMessage
from app.core.config import get_settings
from app.services.mail_templates import (
    application_decision_email,
    hired_email,
    portal_link,
    screening_access_email,
    screening_submission_email,
    shortlist_email,
    timeline_email,
)

logger = logging.getLogger(__name__)


class EmailService:
    def __init__(
        self,
        smtp_server: str = "smtp.gmail.com",
        smtp_port: int = 587,
        sender_email: str = "",
        sender_password: str = "",
        auth_username: str | None = None,
    ):
        self.smtp_server = smtp_server
        self.smtp_port = smtp_port
        self.sender_email = sender_email
        self.sender_password = sender_password.strip()
        self.auth_username = auth_username or sender_email

    def _smtp_password(self) -> str:
        # Gmail app passwords are often copied with spaces for readability.
        if "gmail" in (self.smtp_server or "").lower():
            return self.sender_password.replace(" ", "")
        return self.sender_password

    def _send(self, message):
        try:
            with smtplib.SMTP(self.smtp_server, self.smtp_port, timeout=10) as server:
                server.starttls(context=ssl.create_default_context())
                server.login(self.auth_username, self._smtp_password())
                server.send_message(message)
            return True
        except (OSError, smtplib.SMTPException, ValueError):
            logger.warning("Email delivery failed")
            return False

    def send_authorization_email(self, *, recipient_email, candidate_name, job_title, setup_url):
        body = shortlist_email(candidate_name, job_title, recipient_email, setup_url)
        return self._send(body.message(self.sender_email, recipient_email, f"You've been shortlisted · {job_title}"))

    def send_screening_access_email(
        self, *, recipient_email, candidate_name, job_title, setup_url, tests, setup_required
    ):
        body = screening_access_email(
            candidate_name,
            job_title,
            recipient_email,
            setup_url,
            tests,
            setup_required=setup_required,
        )
        return self._send(
            body.message(
                self.sender_email,
                recipient_email,
                f"Congratulations — screening tests assigned · {job_title}",
            )
        )

    def send_hired_email(self, *, recipient_email, candidate_name, job_title):
        body = hired_email(candidate_name, job_title)
        return self._send(
            body.message(self.sender_email, recipient_email, f"Congratulations and welcome to the team! · {job_title}")
        )

    def send_application_decision_email(self, *, recipient_email, candidate_name, job_title):
        body = application_decision_email(candidate_name, job_title)
        return self._send(
            body.message(self.sender_email, recipient_email, f"An update on your application for {job_title}")
        )

    def send_screening_submission_email(self, *, recipient_email, candidate_name, job_title):
        body = screening_submission_email(candidate_name, job_title)
        return self._send(
            body.message(self.sender_email, recipient_email, f"Your screening tests were submitted · {job_title}")
        )

    def send_test_email(self, recipient_email: str) -> bool:
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = self.sender_email, recipient_email, "HireFlow email test"
        message.set_content("This is a test message from HireFlow.")
        return self._send(message)

    def send_interview_notification(self, *, recipient_email, candidate_name, job_role, meeting_title,
                                    start_display, join_url, is_update=False, interview_type="hr"):
        stage = "Technical" if interview_type.lower() == "tr" else "HR"
        title = "Interview timeline updated" if is_update else "Interview confirmed"
        date, _, time = start_display.partition(" ")
        portal = portal_link(get_settings().candidate_portal_url, audience="candidate", view="interviews")
        body = timeline_email(candidate_name, candidate_name, job_role, title,
                              "Your interview time has been updated." if is_update else "Your interview has been scheduled.",
                              date, time, [(meeting_title, f"{start_display} · {stage}", "Scheduled")],
                              join_url or portal, action="Join interview" if join_url else "View interview details",
                              note="Please check your camera and microphone before your interview.")
        return self._send(body.message(self.sender_email, recipient_email, f"{title} · {job_role}"))

    def send_meeting_cancellation(self, *, recipient_email, candidate_name, job_role, meeting_title, start_display):
        date, _, time = start_display.partition(" ")
        body = timeline_email(candidate_name, candidate_name, job_role, "Interview cancelled",
                              "The interview below has been cancelled.", date, time,
                              [(meeting_title, start_display, "Cancelled")],
                              portal_link(get_settings().candidate_portal_url, audience="candidate", view="interviews"),
                              action="Go to dashboard", note="Your hiring team will let you know if a new time is arranged.")
        return self._send(body.message(self.sender_email, recipient_email, f"Interview cancelled · {job_role}"))
