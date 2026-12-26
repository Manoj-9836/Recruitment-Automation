"""Commit the role and its notification queue together. Deliver only after commit."""
from app.services.interview_policy import START_HOUR, STEP, MINUTES
from app.services.mail_outbox import queue_mail, deliver
import hashlib
import json
import logging
import secrets
import smtplib
import ssl
import time
from datetime import datetime, timedelta, timezone as tz
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings
from app.db.models.recruitment import (
    CandidateModel, JobPostingModel, RecruiterAssignmentModel as Assignment, RecruiterInviteModel as Invite,
    RecruiterNoticeModel as Notice, UserModel,
)
from app.services.recruiter_assignments import assignment_map
from app.services.mail_templates import assignment_email, portal_link, timeline_email

logger = logging.getLogger(__name__)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def role_details(job):
    return {"Role": job.title, "Department": job.department, "Location": job.location,
            "Work type": job.work_type, "Application deadline": job.application_deadline,
            "Status": "Open" if job.is_active else "Closed"}


async def queue_notices(db, job):
    team = (await assignment_map(db, [job.id])).get(job.id, [])
    by_email = {}
    for assignment in team:
        by_email.setdefault(assignment["email"], []).append(assignment)
    old = {n.email: n for n in await db.scalars(select(Notice).where(Notice.job_id == job.id))}
    for email, rows in by_email.items():
        signature = digest(json.dumps([role_details(job), rows], sort_keys=True))
        notice = old.pop(email, None)
        if notice is None:
            db.add(Notice(job_id=job.id, email=email, signature=signature, status="pending"))
        elif notice.signature != signature:
            notice.signature, notice.status = signature, "pending"
    for notice in old.values():
        await db.delete(notice)


def send_message(email, subject, body):
    settings = get_settings()
    if not settings.smtp_sender_email or not settings.smtp_sender_password:
        raise RuntimeError("Email delivery is not configured.")
    mail = body.message(settings.smtp_sender_email, email, subject)
    with smtplib.SMTP(settings.smtp_server, settings.smtp_port, timeout=10) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        smtp.login(settings.smtp_sender_email, settings.smtp_sender_password)
        smtp.send_message(mail)


def queue_loop_update(db, version, candidate_name, job_title, day, timezone, sessions, *, candidate_email, candidate_id, job_id, admin_email,
                           ):
    settings = get_settings()
    recruiter_url = portal_link(settings.frontend_base_url, job=job_id, applicant=candidate_id, view="assignments")
    candidate_url = portal_link(settings.candidate_portal_url, audience="candidate", application=candidate_id, view="interviews")
    recipients = {s["email"]: (s["name"], recruiter_url, "Your interview sessions are booked.", False)
                  for s in sessions}
    recipients[admin_email.lower()] = ("Admin", settings.frontend_base_url, "The interview timeline is booked.", True)
    recipients[candidate_email.lower()] = (candidate_name, candidate_url, "Your interview schedule is confirmed.", True)
    morning = datetime.fromisoformat(day).replace(hour=START_HOUR, tzinfo=ZoneInfo(timezone))
    ordered = sorted(sessions, key=lambda s: s["start"])
    queued = []
    for index, (email, (name, url, intro, full)) in enumerate(recipients.items(), 1):
        is_candidate = email == candidate_email.lower()
        rows = []
        for i, slot in enumerate(ordered, 1):
            if not full and slot["email"] != email:
                continue
            start = morning + timedelta(minutes=STEP * slot["start"])
            end = start + timedelta(minutes=MINUTES)
            stage = "HR" if slot["type"] == "HR" else "Technical"
            if not rows:
                first_time = start.strftime("%I:%M %p")
            description = f"{start:%I:%M %p} – {end:%I:%M %p} · {stage} · {slot['name']}"
            calendar_url = ""
            destination = slot["zoomJoinUrl"] if full else portal_link(recruiter_url, stage=slot["type"])
            if is_candidate:
                destination = portal_link(candidate_url, session=slot["sessionKey"])
                dates = "/".join(t.astimezone(tz.utc).strftime("%Y%m%dT%H%M%SZ") for t in (start, end))
                calendar_url = portal_link(
                    "https://calendar.google.com/calendar/render", action="TEMPLATE", dates=dates,
                    text=f"{job_title} - {stage} interview with {slot['name']}", details=destination)
            rows.append((f"Session {i}", description, "Scheduled" if rows else "Upcoming",
                         destination, calendar_url))
        options = {}
        if is_candidate:
            options = dict(join_label="Open interview room", note=(
                "Sign in to HireFlow to wait for your interviewer. Join Zoom appears once they start your session. "
                "Need to reschedule? Reply to this email with your preferred dates, times and time zone. "
                "Your current schedule stays in place until we confirm a change."))
        elif not full:
            options = dict(join_label="Open assignment", note=(
                "Click Start in Assignments when you are ready. This opens Zoom and lets the candidate join."))
        body = timeline_email(name, candidate_name, job_title, "Interview timeline updated", intro,
                              day, f"{first_time} {timezone}", rows, url, **options)
        key = queue_mail(db, "timeline", email, body=body, candidate=candidate_id,
                         version=version, subject=f"Interview timeline updated - {job_title}")
        queued.append((key, email))
    return queued


async def new_setup_token(db, email):
    now = int(time.time())
    await db.execute(delete(Invite).where(Invite.email == email, Invite.expires <= now))
    if await db.get(Invite, email):
        return None
    token = secrets.token_urlsafe(32)
    try:
        async with db.begin_nested():
            db.add(Invite(email=email, digest=digest(token), expires=now+48*3600))
            await db.flush()
    except IntegrityError:
        return None  # A concurrent delivery already issued this person's invitation.
    return token


async def deliver_one(db, job_id, email, signature):
    # The conditional write also serializes delivery of a given revision across workers.
    claimed = await db.execute(update(Notice).where(
        Notice.job_id == job_id, Notice.email == email, Notice.signature == signature,
        Notice.status.in_(["pending", "failed"])).values(status="sending"))
    if not claimed.rowcount:
        await db.commit()
        return
    job = await db.get(JobPostingModel, job_id)
    team = await db.scalars(select(Assignment).where(
        Assignment.job_id == job_id, Assignment.email == email).order_by(Assignment.type))
    assignments = list(team)
    if not assignments or not job:
        await db.execute(delete(Notice).where(Notice.email == email, Notice.job_id == job_id))
        await db.commit()
        return
    try:
        # Commit the setup link and encrypted delivery request together.
        async with db.begin_nested():
            user = await db.scalar(select(UserModel.id).where(func.lower(UserModel.email) == email))
            token = None if user else await new_setup_token(db, email)
            applicants = select(CandidateModel).where(CandidateModel.job_id == job_id)
            count = await db.scalar(select(func.count()).select_from(applicants.subquery()))
            person = await db.scalar(applicants.limit(1)) if count == 1 else None
            dashboard = portal_link(get_settings().frontend_base_url, view="assignments", job=job_id,
                                    applicant=person.id if person else None)
            url = portal_link(dashboard, fragment="setup-recruiter="+token) if token else dashboard
            if token:
                instruction = "Set up your recruiter account within 48 hours to review this role."
            elif user:
                instruction = "Sign in to review your assignments."
            else:
                instruction = "Use your earlier invitation to finish account setup, then sign in."
            body = assignment_email(assignments[0].name, job.title, role_details(job),
                                    ", ".join(f"{r.name} ({r.type})" for r in assignments),
                                    url, instruction, candidate=(person.candidate_name,person.email) if person else None,
                                    applicant_count=count, setup=bool(token), dashboard=dashboard)
            subject = f"Recruiter assignment · {job.title}"
            key = queue_mail(db, "assignment", email, body=body, subject=subject,
                             job=job_id, signature=signature, digest=digest(token) if token else None)
    except (ValueError, RuntimeError):
        await db.execute(update(Notice).where(Notice.job_id == job_id, Notice.email == email,
                                              Notice.signature == signature).values(status="failed"))
        await db.commit()
        return
    await db.commit()
    await deliver(db.bind, key)
    db.expire_all()


async def recover_notices():
    from app.db.session import AsyncSessionLocal
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(select(Notice.job_id, Notice.email, Notice.signature)
                                 .where(Notice.status == "pending").limit(100))).all()
        for row in rows:
            await deliver_one(db, *row)



async def deliver_after_save(bind, job_id):
    from sqlalchemy.ext.asyncio import AsyncSession
    async with AsyncSession(bind, expire_on_commit=False) as db:
        await deliver_queued(db, job_id)


async def deliver_queued(db, job_id):
    rows = (await db.execute(select(Notice.email, Notice.signature).where(
        Notice.job_id == job_id, Notice.status.in_(["pending", "failed"])).order_by(Notice.email))).all()
    for email, signature in rows:
        await deliver_one(db, job_id, email, signature)
