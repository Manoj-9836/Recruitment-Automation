from __future__ import annotations

import asyncio
import logging
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4
from random import choice
from zoneinfo import ZoneInfo

from sqlalchemy import select, func
from sqlalchemy.orm import defer, load_only
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models.recruitment import (
    CandidateModel,
    InterviewLoopModel,
    InterviewMeetingModel,
    JobPostingModel,
    RoundScoreModel,
)
from app.services.email_service import EmailService
from app.services.interview_loops import session_key, zoom_access
from app.services.google_calendar_client import (
    delete_event,
    fetch_freebusy,
    insert_event,
    parse_busy_intervals,
    patch_event,
    utc_range,
)
from app.services.integration_tokens import get_valid_access_token
from app.services.zoom_client import (
    create_scheduled_meeting,
    delete_meeting as zoom_delete_meeting,
    to_zoom_start_time,
    update_meeting,
)

logger = logging.getLogger(__name__)

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.append(str(REPO_ROOT))


def _slot_free(
    slot_start: datetime,
    slot_end: datetime,
    busy: list[tuple[datetime, datetime]],
) -> bool:
    for b0, b1 in busy:
        if slot_start < b1 and b0 < slot_end:
            return False
    return True


def find_free_slots(
    busy_utc: list[tuple[datetime, datetime]],
    *,
    tz_name: str,
    duration_minutes: int,
    work_start_hour: int,
    work_end_hour: int,
    horizon_days: int = 14,
    max_slots: int = 12,
) -> list[tuple[datetime, datetime]]:
    """Generate UTC slot ranges that fit within working hours and avoid busy periods."""
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz = timezone.utc
        tz_name = "UTC"

    now_local = datetime.now(tz)
    today = now_local.date()
    result: list[tuple[datetime, datetime]] = []

    for delta in range(horizon_days):
        day: date = today + timedelta(days=delta)
        day_start = datetime.combine(day, time(work_start_hour, 0), tzinfo=tz)
        day_end = datetime.combine(day, time(work_end_hour, 0), tzinfo=tz)
        t = day_start
        if delta == 0:
            buffer = now_local + timedelta(minutes=10)
            if t < buffer:
                t = buffer.replace(second=0, microsecond=0)
        step = 15
        while t + timedelta(minutes=duration_minutes) <= day_end:
            s_utc = t.astimezone(timezone.utc)
            e_utc = (t + timedelta(minutes=duration_minutes)).astimezone(timezone.utc)
            if _slot_free(s_utc, e_utc, busy_utc):
                result.append((s_utc, e_utc))
                if len(result) >= max_slots:
                    return result
            t += timedelta(minutes=step)

    return result


def _safe_pick_slot_adk(
    slots: list[tuple[datetime, datetime]],
    candidate_name: str,
    job_role: str,
) -> int:
    try:
        from ai.adk.orchestrators.meeting_schedular_orchestrator import (  # noqa: E402
            pick_slot_with_adk,
        )

        slots_iso = [
            (s.isoformat().replace("+00:00", "Z"), e.isoformat().replace("+00:00", "Z"))
            for s, e in slots
        ]
        return pick_slot_with_adk(
            slots_iso=slots_iso,
            candidate_name=candidate_name,
            job_role=job_role,
        )
    except Exception:
        return 0


async def schedule_interview_for_candidate(db: AsyncSession, *, candidate_id: str, duration_minutes: int,
                                          tz_name: str, work_start_hour: int, work_end_hour: int,
                                          interview_type: str = "hr", break_minutes: int = 0):
    candidate = await db.get(CandidateModel, candidate_id)
    if candidate is None:
        raise ValueError("Candidate not found.")
    meetings = await db.scalars(select(InterviewMeetingModel).where(
        InterviewMeetingModel.meeting_status != "cancelled", InterviewMeetingModel.end_at >= datetime.now(timezone.utc)))
    busy = [(_utc(m.start_at) - timedelta(minutes=break_minutes), _utc(m.end_at) + timedelta(minutes=break_minutes)) for m in meetings]
    slots = find_free_slots(busy, tz_name=tz_name, duration_minutes=duration_minutes,
                            work_start_hour=work_start_hour, work_end_hour=work_end_hour, max_slots=500)
    if not slots:
        raise RuntimeError("No interview slots available in these working hours.")
    start, end = choice(slots)
    row = InterviewMeetingModel(id=uuid4().hex, candidate_id=candidate.id, candidate_name=candidate.candidate_name,
        candidate_email=candidate.email, job_role=candidate.job_role, title=f"{interview_type.upper()} interview",
        interview_type=interview_type.lower(), timezone=tz_name, start_at=start, end_at=end, meeting_status="scheduled")
    db.add(row)
    if candidate.status == "pending":
        candidate.status = "selected"
    await db.commit()
    await db.refresh(row)
    return row


def _utc(value: datetime):
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


async def schedule_interview_with_integrations(
    db: AsyncSession,
    *,
    candidate_id: str,
    duration_minutes: int,
    tz_name: str,
    work_start_hour: int,
    work_end_hour: int,
    interview_type: str = "hr",
) -> InterviewMeetingModel:
    settings = get_settings()
    candidate = await db.scalar(select(CandidateModel).where(CandidateModel.id == candidate_id))
    if candidate is None:
        raise ValueError("Candidate not found.")

    google_access = await get_valid_access_token(db, provider="google")
    zoom_access = await get_valid_access_token(db, provider="zoom")

    t_min, t_max = utc_range(14)
    freebusy = await asyncio.to_thread(fetch_freebusy, google_access, time_min=t_min, time_max=t_max)
    busy = parse_busy_intervals(freebusy)

    slots = find_free_slots(
        busy,
        tz_name=tz_name,
        duration_minutes=duration_minutes,
        work_start_hour=work_start_hour,
        work_end_hour=work_end_hour,
    )
    if not slots:
        raise RuntimeError(
            "No free interview slots found in the next two weeks. "
            "Try different working hours or clear your Google Calendar."
        )

    idx = await asyncio.to_thread(
        _safe_pick_slot_adk,
        slots,
        candidate.candidate_name,
        candidate.job_role,
    )
    if idx < 0 or idx >= len(slots):
        idx = 0
    start_utc, end_utc = slots[idx]

    meeting_row = await _create_meeting_with_slot(
        db,
        candidate=candidate,
        start_utc=start_utc,
        end_utc=end_utc,
        tz_name=tz_name,
        duration_minutes=duration_minutes,
        interview_type=interview_type,
        zoom_access=zoom_access,
        google_access=google_access,
    )

    return meeting_row


def interview_meeting_to_dict(row: InterviewMeetingModel) -> dict[str, Any]:
    return {
        "id": row.id,
        "candidateId": row.candidate_id,
        "candidateName": row.candidate_name,
        "jobRole": row.job_role,
        "candidateEmail": row.candidate_email,
        "title": row.title,
        "startAt": _utc(row.start_at).isoformat().replace("+00:00", "Z"),
        "endAt": _utc(row.end_at).isoformat().replace("+00:00", "Z"),
        "timezone": row.timezone,
        "interviewType": row.interview_type,
        "meetingStatus": row.meeting_status,
        "zoomJoinUrl": row.zoom_join_url,
        "zoomMeetingId": row.zoom_meeting_id,
        "googleEventId": row.google_event_id,
        "fullscreenWarnings": row.fullscreen_warnings,
        "confidenceScore": row.confidence_score,
        "eyeContactScore": row.eye_contact_score,
        "finalScore": row.final_score,
    }


async def list_meetings(db: AsyncSession, start=None, end=None) -> list[dict[str, Any]]:
    from app.services.interview_policy import ZONE
    meetings = select(InterviewMeetingModel).options(defer(InterviewMeetingModel.analytics_payload)).where(
        InterviewMeetingModel.meeting_status != "cancelled")
    booked = (select(InterviewLoopModel, CandidateModel)
              .options(load_only(CandidateModel.id, CandidateModel.candidate_name, CandidateModel.job_role,
                                 CandidateModel.email))
              .join(CandidateModel, CandidateModel.id == InterviewLoopModel.candidate_id)
              .where(InterviewLoopModel.booked.is_(True)))
    if start:
        meetings = meetings.where(InterviewMeetingModel.start_at >= start)
        booked = booked.where(InterviewLoopModel.day >= start.astimezone(ZoneInfo(ZONE)).date().isoformat())
    if end:
        meetings = meetings.where(InterviewMeetingModel.start_at < end)
        booked = booked.where(InterviewLoopModel.day <= end.astimezone(ZoneInfo(ZONE)).date().isoformat())
    result = await db.scalars(meetings.order_by(InterviewMeetingModel.start_at.desc()))
    items = [interview_meeting_to_dict(row) for row in result]
    loops = await db.execute(booked)
    for loop, candidate in loops.all():
        for item in _booked_loop_calendar_items(loop, candidate):
            when = datetime.fromisoformat(item["startAt"])
            if (not start or when >= start) and (not end or when < end):
                items.append(item)

    return sorted({item["id"]:item for item in reversed(items)}.values(), key=lambda item: item["startAt"], reverse=True)


def _booked_loop_calendar_items(
    loop: InterviewLoopModel,
    candidate: CandidateModel,
) -> list[dict[str, Any]]:
    from app.services.interview_policy import ZONE, START_HOUR, STEP, MINUTES
    tz = ZoneInfo(ZONE)
    day = date.fromisoformat(loop.day)
    day_start = datetime.combine(day, time(START_HOUR), tzinfo=tz)
    items: list[dict[str, Any]] = []
    for index, session in enumerate(loop.sessions or []):
        start = day_start + timedelta(minutes=int(session["start"]) * STEP)
        end = start + timedelta(minutes=MINUTES)
        items.append(
            {
                "id": f"loop-{loop.candidate_id}-{loop.day}-{index}",
                "candidateId": candidate.id,
                "candidateName": candidate.candidate_name,
                "jobRole": candidate.job_role,
                "candidateEmail": candidate.email,
                "title": (f"{session['type']} interview · {session['name']}" if session.get("name") else f"Onsite session {index + 1}"),
                "startAt": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "endAt": end.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "timezone": "Asia/Kolkata",
                "interviewType": "onsite",
                "meetingStatus": "scheduled",
                "zoomJoinUrl": session.get("zoomJoinUrl"),
                "zoomMeetingId": None,
                "googleEventId": None,
                "fullscreenWarnings": 0,
                "confidenceScore": None,
                "eyeContactScore": None,
                "finalScore": None,
            }
        )
    return items


async def list_meetings_for_candidate(db: AsyncSession, *, candidate_id: str) -> list[dict[str, Any]]:
    result = await db.scalars(
        select(InterviewMeetingModel)
        .where(InterviewMeetingModel.candidate_id == candidate_id)
        .order_by(InterviewMeetingModel.start_at.asc())
    )
    # Materialized loop rows can outlive a cancellation. Only the current
    # booking is authoritative for loop rooms and their access state.
    items = {r.id: interview_meeting_to_dict(r) for r in result if not r.id.startswith("loop-")}
    loop = await db.get(InterviewLoopModel, candidate_id)
    if loop and loop.booked:
        candidate = await db.get(CandidateModel, candidate_id)
        if candidate:
            for slot, item in zip(loop.sessions, _booked_loop_calendar_items(loop, candidate)):
                if slot.get("zoomJoinUrl"):
                    access = zoom_access(loop.day, slot)
                    item["sessionKey"] = session_key(candidate_id, loop.day, slot)
                    item["zoomAccess"] = access
                    if access != "open":
                        item["zoomJoinUrl"] = None
                    if access == "ended":
                        item["meetingStatus"] = "completed"
                items[item["id"]] = item
    return sorted(items.values(), key=lambda item: item["startAt"])


async def shortlist_candidates_for_tr(
    db: AsyncSession,
    *,
    threshold: int,
) -> list[dict[str, Any]]:
    C, J, M, S = CandidateModel, JobPostingModel, InterviewMeetingModel, RoundScoreModel
    average = func.avg(S.percentage)
    scores = (select(S.candidate_id, S.job_id, func.count(func.distinct(S.round_index)).label("completed"),
                     average.label("average"))
              .where(S.is_completed.is_(True)).group_by(S.candidate_id, S.job_id)
              .having(average >= threshold).subquery())
    existing = select(M.id).where(M.candidate_id == C.id, func.lower(M.interview_type) == "tr",
                                   func.lower(M.meeting_status) != "cancelled").exists()
    rows = await db.execute(select(C.id, C.candidate_name, C.email, C.job_role,
                                   J.interview_rounds, scores.c.completed, scores.c.average)
        .select_from(C).join(scores, (scores.c.candidate_id == C.id) & (scores.c.job_id == C.job_id)).join(J, J.id == scores.c.job_id)
        .where(~existing).order_by(scores.c.average.desc(), C.id))
    return [dict(candidateId=row.id, candidateName=row.candidate_name, candidateEmail=row.email,
                 jobRole=row.job_role, averageScore=round(float(row.average), 2))
            for row in rows if row.interview_rounds and row.completed >= len(row.interview_rounds)]


async def schedule_shortlisted_candidates(db: AsyncSession, *, threshold: int, **options):
    scheduled, failed = [], []
    for item in await shortlist_candidates_for_tr(db, threshold=threshold):
        try:
            scheduled.append(await schedule_interview_for_candidate(db, candidate_id=item["candidateId"], **options))
        except (RuntimeError, ValueError) as exc:
            failed.append(f"{item['candidateName']}: {exc}")
    return scheduled, failed


async def schedule_shortlisted_with_integrations(
    db: AsyncSession,
    *,
    threshold: int,
    duration_minutes: int,
    tz_name: str,
    work_start_hour: int,
    work_end_hour: int,
    break_minutes: int,
    interview_type: str,
) -> tuple[list[InterviewMeetingModel], list[str]]:
    google_access = await get_valid_access_token(db, provider="google")
    zoom_access = await get_valid_access_token(db, provider="zoom")

    t_min, t_max = utc_range(14)
    freebusy = await asyncio.to_thread(fetch_freebusy, google_access, time_min=t_min, time_max=t_max)
    occupied = parse_busy_intervals(freebusy)

    existing_meetings = (await db.scalars(select(InterviewMeetingModel))).all()
    for meeting in existing_meetings:
        if meeting.meeting_status == "cancelled":
            continue
        occupied.append((meeting.start_at.astimezone(timezone.utc), meeting.end_at.astimezone(timezone.utc)))

    shortlisted = await shortlist_candidates_for_tr(db, threshold=threshold)
    scheduled: list[InterviewMeetingModel] = []
    failed: list[str] = []

    for item in shortlisted:
        candidate = await db.scalar(select(CandidateModel).where(CandidateModel.id == item["candidateId"]))
        if candidate is None:
            failed.append(f"{item['candidateName']}: candidate not found")
            continue

        slots = find_free_slots(
            occupied,
            tz_name=tz_name,
            duration_minutes=duration_minutes,
            work_start_hour=work_start_hour,
            work_end_hour=work_end_hour,
            max_slots=6,
        )
        if not slots:
            failed.append(f"{item['candidateName']}: no free slot available")
            continue

        idx = await asyncio.to_thread(
            _safe_pick_slot_adk,
            slots,
            candidate.candidate_name,
            candidate.job_role,
        )
        if idx < 0 or idx >= len(slots):
            idx = 0
        start_utc, end_utc = slots[idx]

        try:
            row = await _create_meeting_with_slot(
                db,
                candidate=candidate,
                start_utc=start_utc,
                end_utc=end_utc,
                tz_name=tz_name,
                duration_minutes=duration_minutes,
                interview_type=interview_type,
                zoom_access=zoom_access,
                google_access=google_access,
            )
            scheduled.append(row)
            occupied.append((start_utc, end_utc + timedelta(minutes=break_minutes)))
        except Exception as exc:
            failed.append(f"{item['candidateName']}: {exc}")

    return scheduled, failed


async def mark_meeting_status(
    db: AsyncSession,
    *,
    meeting_id: str,
    status_value: str,
) -> InterviewMeetingModel:
    row = await db.scalar(select(InterviewMeetingModel).where(InterviewMeetingModel.id == meeting_id))
    if row is None:
        raise ValueError("Meeting not found.")
    row.meeting_status = status_value
    await db.commit()
    await db.refresh(row)

    return row


async def increment_fullscreen_warning(db: AsyncSession, *, meeting_id: str) -> InterviewMeetingModel:
    row = await db.scalar(select(InterviewMeetingModel).where(InterviewMeetingModel.id == meeting_id))
    if row is None:
        raise ValueError("Meeting not found.")
    await db.execute(InterviewMeetingModel.__table__.update().where(
        InterviewMeetingModel.id == meeting_id).values(fullscreen_warnings=InterviewMeetingModel.fullscreen_warnings + 1))
    await db.commit()
    await db.refresh(row)
    return row


async def save_meeting_analytics(
    db: AsyncSession,
    *,
    meeting_id: str,
    source: str,
    confidence_score: float | None,
    eye_contact_score: float | None,
    final_score: float | None,
) -> InterviewMeetingModel:
    row = await db.scalar(select(InterviewMeetingModel).where(InterviewMeetingModel.id == meeting_id))
    if row is None:
        raise ValueError("Meeting not found.")

    row.confidence_score = confidence_score if confidence_score is not None else row.confidence_score
    row.eye_contact_score = eye_contact_score if eye_contact_score is not None else row.eye_contact_score
    row.final_score = final_score if final_score is not None else row.final_score

    payload = dict(row.analytics_payload or {})
    payload[str(source)] = {
        "confidenceScore": confidence_score,
        "eyeContactScore": eye_contact_score,
        "finalScore": final_score,
        "savedAt": datetime.now(timezone.utc).isoformat(),
    }
    row.analytics_payload = payload

    await db.commit()
    await db.refresh(row)
    return row


async def _create_meeting_with_slot(
    db: AsyncSession,
    *,
    candidate: CandidateModel,
    start_utc: datetime,
    end_utc: datetime,
    tz_name: str,
    duration_minutes: int,
    interview_type: str,
    zoom_access: str,
    google_access: str,
) -> InterviewMeetingModel:
    normalized_type = (interview_type or "hr").strip().lower()
    if normalized_type not in {"tr", "hr"}:
        normalized_type = "hr"

    prefix = "TR Interview" if normalized_type == "tr" else "HR Interview"
    title = f"{prefix}: {candidate.candidate_name} — {candidate.job_role}"
    zoom_start, zoom_tz = to_zoom_start_time(start_utc, tz_name)

    zoom_payload = await asyncio.to_thread(
        create_scheduled_meeting,
        zoom_access,
        topic=title,
        start_time=zoom_start,
        duration_minutes=duration_minutes,
        timezone=zoom_tz,
    )
    join_url = str(zoom_payload.get("join_url") or "")
    meeting_numeric_id = str(zoom_payload.get("id") or "")
    if not join_url:
        raise RuntimeError("Zoom did not return a join URL.")

    description = (
        f"Candidate: {candidate.candidate_name}\n"
        f"Email: {candidate.email}\n"
        f"Interview type: {normalized_type.upper()}\n\n"
        f"Join Zoom: {join_url}"
    )
    g_event = await asyncio.to_thread(
        insert_event,
        google_access,
        summary=title,
        description=description,
        start=start_utc,
        end=end_utc,
        timezone_name=tz_name,
    )
    event_id = str(g_event.get("id") or "")

    meeting_row = InterviewMeetingModel(
        id=uuid4().hex,
        candidate_id=candidate.id,
        candidate_name=candidate.candidate_name,
        job_role=candidate.job_role,
        candidate_email=candidate.email,
        title=title,
        start_at=start_utc,
        end_at=end_utc,
        timezone=tz_name,
        interview_type=normalized_type,
        meeting_status="scheduled",
        zoom_meeting_id=meeting_numeric_id or None,
        zoom_join_url=join_url,
        google_event_id=event_id or None,
    )
    db.add(meeting_row)

    candidate.zoom_link = join_url
    if candidate.status == "pending":
        candidate.status = "selected"

    await db.commit()
    await db.refresh(meeting_row)

    settings = get_settings()
    email = EmailService(
        smtp_server=settings.smtp_server,
        smtp_port=settings.smtp_port,
        sender_email=settings.smtp_sender_email,
        sender_password=settings.smtp_sender_password,
    )
    if settings.smtp_sender_email and settings.smtp_sender_password:
        try:
            target_tz = ZoneInfo(tz_name) if tz_name != "UTC" else timezone.utc
        except Exception:
            target_tz = timezone.utc
        start_display = start_utc.astimezone(target_tz).strftime("%Y-%m-%d %H:%M %Z")
        sent = email.send_interview_notification(
            recipient_email=candidate.email,
            candidate_name=candidate.candidate_name,
            job_role=f"{candidate.job_role} ({normalized_type.upper()})",
            meeting_title=title,
            start_display=start_display,
            join_url=join_url,
            is_update=False,
            interview_type=normalized_type,
        )
        if not sent:
            logger.error(
                "Interview notification email failed for candidate=%s meeting=%s type=%s",
                candidate.id,
                meeting_row.id,
                normalized_type,
            )

    return meeting_row


async def delete_interview_meeting(db: AsyncSession, *, meeting_id: str) -> None:
    row = await db.get(InterviewMeetingModel, meeting_id)
    if row is None:
        raise ValueError("Meeting not found.")
    await db.delete(row)
    await db.commit()


async def delete_interview_with_integrations(db: AsyncSession, *, meeting_id: str) -> None:
    """Remove Zoom + Google Calendar events, email candidate, clear candidate link, delete row."""
    row = await db.scalar(select(InterviewMeetingModel).where(InterviewMeetingModel.id == meeting_id))
    if row is None:
        raise ValueError("Meeting not found.")

    settings = get_settings()
    zoom_access = await get_valid_access_token(db, provider="zoom")
    google_access = await get_valid_access_token(db, provider="google")

    if row.zoom_meeting_id:
        await asyncio.to_thread(zoom_delete_meeting, zoom_access, meeting_id=str(row.zoom_meeting_id))
    if row.google_event_id:
        await asyncio.to_thread(delete_event, google_access, event_id=row.google_event_id)

    try:
        tz_display = (
            ZoneInfo(row.timezone)
            if row.timezone and row.timezone.upper() != "UTC"
            else timezone.utc
        )
    except Exception:
        tz_display = timezone.utc
    start_display = row.start_at.astimezone(tz_display).strftime("%Y-%m-%d %H:%M %Z")

    email = EmailService(
        smtp_server=settings.smtp_server,
        smtp_port=settings.smtp_port,
        sender_email=settings.smtp_sender_email,
        sender_password=settings.smtp_sender_password,
    )
    if settings.smtp_sender_email and settings.smtp_sender_password:
        email.send_meeting_cancellation(
            recipient_email=row.candidate_email,
            candidate_name=row.candidate_name,
            job_role=row.job_role,
            meeting_title=row.title,
            start_display=start_display,
        )

    candidate = await db.scalar(select(CandidateModel).where(CandidateModel.id == row.candidate_id))
    if (
        candidate
        and candidate.zoom_link
        and row.zoom_join_url
        and candidate.zoom_link.strip() == row.zoom_join_url.strip()
    ):
        candidate.zoom_link = None

    await db.delete(row)
    await db.commit()


def _parse_iso_to_utc(value: str) -> datetime:
    s = value.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


async def update_interview_meeting(db: AsyncSession, *, meeting_id: str, start_iso: str, end_iso: str, tz_name: str):
    row = await db.get(InterviewMeetingModel, meeting_id)
    if row is None:
        raise ValueError("Meeting not found.")
    start, end = _parse_iso_to_utc(start_iso), _parse_iso_to_utc(end_iso)
    if end - start < timedelta(minutes=15):
        raise ValueError("Meeting must be at least 15 minutes.")
    row.start_at, row.end_at, row.timezone = start, end, tz_name
    await db.commit()
    await db.refresh(row)
    return row


async def update_interview_with_integrations(
    db: AsyncSession,
    *,
    meeting_id: str,
    start_iso: str,
    end_iso: str,
    tz_name: str,
) -> InterviewMeetingModel:
    settings = get_settings()
    row = await db.scalar(select(InterviewMeetingModel).where(InterviewMeetingModel.id == meeting_id))
    if row is None:
        raise ValueError("Meeting not found.")

    start_utc = _parse_iso_to_utc(start_iso)
    end_utc = _parse_iso_to_utc(end_iso)
    if end_utc <= start_utc:
        raise ValueError("endAt must be after startAt.")

    duration_minutes = int((end_utc - start_utc).total_seconds() // 60)
    if duration_minutes < 15:
        raise ValueError("Meeting must be at least 15 minutes.")

    google_access = await get_valid_access_token(db, provider="google")
    zoom_access = await get_valid_access_token(db, provider="zoom")

    zoom_start, zoom_tz = to_zoom_start_time(start_utc, tz_name)
    if row.zoom_meeting_id:
        await asyncio.to_thread(
            update_meeting,
            zoom_access,
            meeting_id=row.zoom_meeting_id,
            start_time=zoom_start,
            duration_minutes=duration_minutes,
            timezone=zoom_tz,
        )

    join_url = row.zoom_join_url or ""
    description = f"Candidate: {row.candidate_name}\nEmail: {row.candidate_email}\n\nJoin Zoom: {join_url}"

    if row.google_event_id:
        await asyncio.to_thread(
            patch_event,
            google_access,
            event_id=row.google_event_id,
            summary=row.title,
            description=description,
            start=start_utc,
            end=end_utc,
            timezone_name=tz_name,
        )

    row.start_at = start_utc
    row.end_at = end_utc
    row.timezone = tz_name
    await db.commit()
    await db.refresh(row)

    email = EmailService(
        smtp_server=settings.smtp_server,
        smtp_port=settings.smtp_port,
        sender_email=settings.smtp_sender_email,
        sender_password=settings.smtp_sender_password,
    )
    if settings.smtp_sender_email and settings.smtp_sender_password and join_url:
        start_display = start_utc.astimezone(
            ZoneInfo(tz_name) if tz_name != "UTC" else timezone.utc
        ).strftime("%Y-%m-%d %H:%M %Z")
        email.send_interview_notification(
            recipient_email=row.candidate_email,
            candidate_name=row.candidate_name,
            job_role=row.job_role,
            meeting_title=row.title,
            start_display=start_display,
            join_url=join_url,
            is_update=True,
            interview_type=row.interview_type,
        )

    return row
