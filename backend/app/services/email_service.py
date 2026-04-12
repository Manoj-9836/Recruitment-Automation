from __future__ import annotations

import html
import logging
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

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

    def send_authorization_email(
        self,
        recipient_email: str,
        candidate_name: str,
        username: str,
        password: str,
        job_title: str,
        portal_url: str = "http://localhost:5173",
    ) -> bool:
        """Send authorization email with login credentials to candidate."""
        try:
            # Create email message
            msg = MIMEMultipart("alternative")
            msg["Subject"] = "Congratulations! You've Been Shortlisted - Portal Access Granted"
            msg["From"] = self.sender_email
            msg["To"] = recipient_email

            # HTML email body
            html = f"""
            <html>
                <head>
                    <style>
                        body {{ font-family: 'Arial', sans-serif; line-height: 1.6; color: #333; }}
                        .container {{ max-width: 600px; margin: 0 auto; padding: 20px; }}
                        .header {{ background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; text-align: center; border-radius: 8px 8px 0 0; }}
                        .content {{ background-color: #f9f9f9; padding: 30px; border: 1px solid #ddd; border-radius: 0 0 8px 8px; }}
                        .credentials-box {{ background-color: white; border-left: 4px solid #667eea; padding: 15px; margin: 20px 0; border-radius: 4px; }}
                        .credential-row {{ margin: 10px 0; font-size: 14px; }}
                        .label {{ font-weight: bold; color: #667eea; display: inline-block; width: 120px; }}
                        .value {{ font-family: 'Courier New', monospace; background-color: #f0f0f0; padding: 5px 10px; border-radius: 3px; display: inline-block; }}
                        .cta-button {{ display: inline-block; background-color: #667eea; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; margin-top: 20px; }}
                        .footer {{ text-align: center; margin-top: 30px; font-size: 12px; color: #666; }}
                        h2 {{ color: #667eea; }}
                        .emphasis {{ color: #667eea; font-weight: bold; }}
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header">
                            <h1>🎉 Congratulations!</h1>
                        </div>
                        <div class="content">
                            <p>Dear <span class="emphasis">{candidate_name}</span>,</p>
                            
                            <p>We are pleased to inform you that you have been <span class="emphasis">shortlisted</span> for the position of <span class="emphasis">{job_title}</span>!</p>
                            
                            <p>Your application impressed our team, and we would like to move forward with you in our recruitment process. To access your candidate portal and begin the assessment rounds, please use the credentials below:</p>
                            
                            <div class="credentials-box">
                                <div class="credential-row">
                                    <span class="label">Username:</span>
                                    <span class="value">{username}</span>
                                </div>
                                <div class="credential-row">
                                    <span class="label">Password:</span>
                                    <span class="value">{password}</span>
                                </div>
                            </div>
                            
                            <p><strong>Next Steps:</strong></p>
                            <ol>
                                <li>Log in to your candidate portal using the credentials above</li>
                                <li>Complete the assessment rounds as per the schedule</li>
                                <li>You will receive further communication regarding interview dates</li>
                            </ol>
                            
                            <p><strong>Important:</strong> Please keep your password secure and do not share it with anyone. We recommend changing your password on first login.</p>
                            
                            <a href="{portal_url}" class="cta-button">Access Your Portal</a>
                            
                            <p style="margin-top: 30px;">If you have any questions or technical issues, please don't hesitate to contact our HR team.</p>
                            
                            <p>Best regards,<br><strong>Recruitment Team</strong></p>
                        </div>
                        <div class="footer">
                            <p>&copy; 2026 Recruitment Automation. All rights reserved.</p>
                        </div>
                    </div>
                </body>
            </html>
            """

            msg.attach(MIMEText(html, "html"))

            # Send email
            with smtplib.SMTP(self.smtp_server, self.smtp_port) as server:
                server.starttls()
                server.login(self.auth_username, self._smtp_password())
                server.send_message(msg)

            logger.info(f"Authorization email sent successfully to {recipient_email}")
            return True

        except smtplib.SMTPAuthenticationError:
            logger.error("SMTP authentication failed. Check sender_email and sender_password.")
            return False
        except smtplib.SMTPException as e:
            logger.error(f"SMTP error occurred: {e}")
            return False
        except Exception as e:
            logger.error(f"Failed to send authorization email: {e}")
            return False

    def send_test_email(self, recipient_email: str) -> bool:
        """Send a test email to verify SMTP configuration."""
        try:
            msg = MIMEMultipart()
            msg["Subject"] = "Test Email - Recruitment Automation"
            msg["From"] = self.sender_email
            msg["To"] = recipient_email

            body = "This is a test email from the Recruitment Automation system."
            msg.attach(MIMEText(body, "plain"))

            with smtplib.SMTP(self.smtp_server, self.smtp_port) as server:
                server.starttls()
                server.login(self.auth_username, self._smtp_password())
                server.send_message(msg)

            logger.info(f"Test email sent successfully to {recipient_email}")
            return True

        except Exception as e:
            logger.error(f"Failed to send test email: {e}")
            return False

    def send_interview_notification(
        self,
        *,
        recipient_email: str,
        candidate_name: str,
        job_role: str,
        meeting_title: str,
        start_display: str,
        join_url: str,
        is_update: bool = False,
        interview_type: str = "hr",
    ) -> bool:
        """Notify candidate that an interview was scheduled or rescheduled (Zoom link)."""
        try:
            normalized_type = (interview_type or "hr").strip().lower()
            is_tr = normalized_type == "tr"
            subject = (
                f"TR interview update — {job_role}"
                if is_update and is_tr
                else f"Interview update — {job_role}"
                if is_update
                else f"You have been selected for the TR interview — {job_role}"
                if is_tr
                else f"Your interview is confirmed — {job_role}"
            )
            msg = MIMEMultipart("alternative")
            msg["Subject"] = subject
            msg["From"] = self.sender_email
            msg["To"] = recipient_email

            intro = (
                "Your TR interview time has been updated. Please use the details below and the same Zoom link to join."
                if is_update and is_tr
                else "Your interview time has been updated. Please use the details below and the same Zoom link to join."
                if is_update
                else "Congratulations. You have been selected for the TR interview. Please use the details below and the Zoom link to join."
                if is_tr
                else "We’re looking forward to speaking with you. Here are your interview details and Zoom link."
            )

            safe_name = html.escape(candidate_name)
            safe_role = html.escape(job_role)
            safe_title = html.escape(meeting_title)
            safe_start = html.escape(start_display)
            safe_url_text = html.escape(join_url)

            headline = "TR interview updated" if is_update and is_tr else "Interview updated" if is_update else "Selected for TR interview" if is_tr else "Interview confirmed"

            body_html = f"""
            <html>
                <head>
                    <meta charset="utf-8" />
                    <style>
                        body {{ font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.6; color: #333; margin: 0; }}
                        .container {{ max-width: 600px; margin: 0 auto; padding: 20px; }}
                        .header {{
                            background: linear-gradient(135deg, #4f7cac 0%, #2d5a7b 100%);
                            color: white;
                            padding: 28px 24px;
                            text-align: center;
                            border-radius: 10px 10px 0 0;
                        }}
                        .header h1 {{ margin: 0; font-size: 22px; font-weight: 700; }}
                        .header p {{ margin: 10px 0 0; font-size: 14px; opacity: 0.95; }}
                        .content {{
                            background: #f7f9fb;
                            padding: 28px 24px;
                            border: 1px solid #e2e8f0;
                            border-top: none;
                            border-radius: 0 0 10px 10px;
                        }}
                        .details {{
                            background: #fff;
                            border-left: 4px solid #4f7cac;
                            border-radius: 6px;
                            padding: 18px 20px;
                            margin: 20px 0;
                            box-shadow: 0 1px 3px rgba(0,0,0,0.06);
                        }}
                        .row {{ margin: 12px 0; font-size: 14px; }}
                        .label {{ color: #4f7cac; font-weight: 700; display: inline-block; min-width: 88px; }}
                        .emphasis {{ color: #1e3a4a; font-weight: 600; }}
                        .cta {{
                            display: inline-block;
                            background: #2d5a7b;
                            color: #fff !important;
                            padding: 14px 28px;
                            text-decoration: none;
                            border-radius: 8px;
                            font-weight: 600;
                            margin: 8px 0 16px;
                        }}
                        .tips {{ font-size: 13px; color: #475569; margin-top: 16px; padding-top: 16px; border-top: 1px solid #e2e8f0; }}
                        .footer {{ text-align: center; margin-top: 24px; font-size: 12px; color: #64748b; }}
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header">
                            <h1>{headline}</h1>
                            <p>{safe_role}</p>
                        </div>
                        <div class="content">
                            <p>Dear <span class="emphasis">{safe_name}</span>,</p>
                            <p>{intro}</p>

                            <div class="details">
                                <div class="row"><span class="label">Role</span> <span class="emphasis">{safe_role}</span></div>
                                <div class="row"><span class="label">Session</span> {safe_title}</div>
                                <div class="row"><span class="label">When</span> {safe_start}</div>
                            </div>

                            <p style="margin-bottom: 8px;"><strong>Join the call</strong></p>
                            <a class="cta" href="{join_url}" target="_blank" rel="noopener noreferrer">Join Zoom meeting</a>
                            <p style="font-size: 13px; color: #64748b; word-break: break-all;">
                                Or paste this link: <a href="{join_url}">{safe_url_text}</a>
                            </p>

                            <div class="tips">
                                <strong>Before you join:</strong> Test your camera and microphone, and join a few minutes early.
                                Need a different time? Reply to this email and we’ll help you reschedule.
                            </div>

                            <p style="margin-top: 24px;">Best regards,<br /><strong>Recruitment Team</strong></p>
                        </div>
                        <div class="footer">
                            <p>This message was sent by your hiring team’s recruitment system.</p>
                        </div>
                    </div>
                </body>
            </html>
            """

            msg.attach(MIMEText(body_html, "html"))

            with smtplib.SMTP(self.smtp_server, self.smtp_port) as server:
                server.starttls()
                server.login(self.auth_username, self._smtp_password())
                server.send_message(msg)

            logger.info("Interview notification sent to %s", recipient_email)
            return True

        except Exception as e:
            logger.error(f"Failed to send interview notification: {e}")
            return False

    def send_meeting_cancellation(
        self,
        *,
        recipient_email: str,
        candidate_name: str,
        job_role: str,
        meeting_title: str,
        start_display: str,
    ) -> bool:
        """Notify candidate that a scheduled interview was cancelled."""
        try:
            msg = MIMEMultipart("alternative")
            msg["Subject"] = f"Interview cancelled — {job_role}"
            msg["From"] = self.sender_email
            msg["To"] = recipient_email

            safe_name = html.escape(candidate_name)
            safe_role = html.escape(job_role)
            safe_title = html.escape(meeting_title)
            safe_start = html.escape(start_display)

            body_html = f"""
            <html>
                <head>
                    <meta charset="utf-8" />
                    <style>
                        body {{ font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.6; color: #333; margin: 0; }}
                        .container {{ max-width: 600px; margin: 0 auto; padding: 20px; }}
                        .header {{
                            background: linear-gradient(135deg, #6b7280 0%, #4b5563 100%);
                            color: white;
                            padding: 28px 24px;
                            text-align: center;
                            border-radius: 10px 10px 0 0;
                        }}
                        .header h1 {{ margin: 0; font-size: 22px; font-weight: 700; }}
                        .content {{
                            background: #f9fafb;
                            padding: 28px 24px;
                            border: 1px solid #e5e7eb;
                            border-top: none;
                            border-radius: 0 0 10px 10px;
                        }}
                        .details {{
                            background: #fff;
                            border-left: 4px solid #9ca3af;
                            border-radius: 6px;
                            padding: 16px 18px;
                            margin: 18px 0;
                            font-size: 14px;
                        }}
                        .label {{ color: #6b7280; font-weight: 600; }}
                        .footer {{ text-align: center; margin-top: 22px; font-size: 12px; color: #9ca3af; }}
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header">
                            <h1>Interview cancelled</h1>
                            <p style="margin:10px 0 0;font-size:14px;opacity:0.95;">{safe_role}</p>
                        </div>
                        <div class="content">
                            <p>Dear <strong>{safe_name}</strong>,</p>
                            <p>We’re sorry to let you know that the following interview session has been
                            <strong>cancelled</strong> by our team. Please accept our apologies for any inconvenience.</p>
                            <div class="details">
                                <p style="margin:0 0 8px;"><span class="label">Session</span><br />{safe_title}</p>
                                <p style="margin:0;"><span class="label">Was scheduled for</span><br />{safe_start}</p>
                            </div>
                            <p>If a new time is arranged, we will send you a separate message. For questions,
                            reply to this email.</p>
                            <p style="margin-top:22px;">Sincerely,<br /><strong>Recruitment Team</strong></p>
                        </div>
                        <div class="footer">
                            <p>This message was sent by your hiring team’s recruitment system.</p>
                        </div>
                    </div>
                </body>
            </html>
            """

            msg.attach(MIMEText(body_html, "html"))

            with smtplib.SMTP(self.smtp_server, self.smtp_port) as server:
                server.starttls()
                server.login(self.auth_username, self._smtp_password())
                server.send_message(msg)

            logger.info("Meeting cancellation email sent to %s", recipient_email)
            return True

        except Exception as e:
            logger.error(f"Failed to send meeting cancellation email: {e}")
            return False
