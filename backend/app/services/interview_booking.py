"""Availability checks and external meeting lifecycle for the admin interview planner."""
import asyncio
from copy import deepcopy
import time
import hashlib
import logging
import secrets
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from fastapi import HTTPException
from sqlalchemy import delete, select

from app.db.models.recruitment import (
    CandidateModel, ConnectedAccount, InterviewLoopModel, InterviewReservationModel,
    JobPostingModel, RecruiterAvailabilityModel,
)
from app.services import google_calendar_client as google, interview_loops as loops, zoom_client as zoom
from app.services.connected_accounts import account_token, owner_key
from app.services.recruiter_assignments import assignment_map
from app.services.recruiter_availability import expand_busy_time
from app.services.recruiter_notifications import queue_loop_update
from app.services.mail_outbox import deliver
from app.utils.json_http import ProviderHTTPError

logger = logging.getLogger(__name__)
DURATION = timedelta(minutes=loops.MINUTES)
CALENDAR = "google-calendar"


def start_time(day, quarter):
    morning = datetime.fromisoformat(day).replace(hour=loops.START_HOUR, tzinfo=loops.LOCAL_TIME)
    return morning + timedelta(minutes=loops.STEP * quarter)


async def context(db, key, version):
    loop = await db.get(InterviewLoopModel, key)
    if not loop:
        raise HTTPException(404, "Interview timeline not found.")
    if loop.version != version:
        raise HTTPException(409, "The timeline changed. Refresh and review it first.")
    candidate = await db.get(CandidateModel, key)
    job = await db.get(JobPostingModel, candidate.job_id) if candidate and candidate.job_id else None
    if not job or not job.is_active or not (
        candidate.pipeline_stage in ("Interview", "Onsite") or
        (candidate.pipeline_stage is None and candidate.status in ("selected", "interview_completed"))
    ):
        raise HTTPException(409, "Choose an active candidate in Interview or Onsite.")
    team = (await assignment_map(db, [job.id])).get(job.id, [])
    if not team:
        raise HTTPException(409, "Assign interviewers to the role before checking availability.")
    return loop, candidate, job, team


async def calendars(db, team, rows, first, last, admin_email):
    if any(row >= len(team) for row in rows):
        raise HTTPException(409, "The interview team changed. Refresh this timeline.")
    await db.commit()
    owner = owner_key("hr", admin_email)
    tokens = {provider: await account_token(db, owner, provider) for provider in ("zoom", CALENDAR)}
    zoom_grant = await db.get(ConnectedAccount, (owner, "zoom"))
    # Positive IDs reserve the shared Zoom host. Interviewer resources are negative.
    resource = 1 + int.from_bytes(hashlib.sha256(zoom_grant.account_email.lower().encode()).digest()[:4],
                                  "big") % (2**31-2)
    await db.commit()
    try:
        result = await asyncio.to_thread(google.fetch_freebusy, tokens[CALENDAR],
                                         time_min=start_time(first, 0), time_max=start_time(last, 36))
        data = result["calendars"]["primary"]
        intervals = google.parse_busy_intervals(result)
        if (data.get("errors") or not isinstance(data["busy"], list)
                or len(intervals) != len(data["busy"])
                or any(not a.tzinfo or not b.tzinfo or a >= b for a, b in intervals)):
            raise ValueError()
    except Exception as exc:
        raise HTTPException(502, "Cannot check the admin calendar. Reconnect Google Calendar in Settings.") from exc

    def available(day, quarter):
        start = start_time(day, quarter)
        return start > datetime.now(loops.LOCAL_TIME) and not any(
            a < start + DURATION and b > start for a, b in intervals)

    return tokens, available, resource


async def suggest(db, key, version, admin_email):
    loop, _, _, team = await context(db, key, version)
    if loops.operation(loop):
        raise HTTPException(409, "Finish provider reconciliation before replanning.")
    if loop.booked:
        raise HTTPException(409, "Reopen the booking before changing the timeline.")
    if loops.pending_cancellations(loop):
        raise HTTPException(409, "Finish cancelling the previous booking before replanning.")
    if any(s.get("pendingZoom") for s in loop.sessions):
        raise HTTPException(409, "Retry booking or detach the saved Zoom meetings before replanning.")
    rows = [item["row"] for item in sorted(loops.projected_sessions(loop, team), key=lambda s: s["start"])]
    tomorrow = datetime.now(loops.LOCAL_TIME).date() + timedelta(days=1)
    days = [(tomorrow + timedelta(days=i)).isoformat() for i in range(14)
            if (tomorrow + timedelta(days=i)).weekday() < 5]
    _, available, host_resource = await calendars(db, team, rows, days[0], days[-1], admin_email)
    panel = loops.panel_for(team)
    rules = list(await db.scalars(select(RecruiterAvailabilityModel).where(
        RecruiterAvailabilityModel.email.in_({m["email"] for m in team}))))
    blocked = {(r.day, r.interviewer, r.quarter) for r in await db.scalars(
        select(InterviewReservationModel).where(InterviewReservationModel.day.in_(days)))}
    for day in days:
        sessions, cursor = [], 0
        for row in rows:
            member = panel[row]
            resource = member["resource"]
            for rule in rules:
                if rule.email == member["email"]:
                    for block in expand_busy_time(rule, plan_day=day, display_timezone=loops.ZONE, resource=resource):
                        blocked.update((day, resource, q) for q in range(block["start"], block["start"] + block["length"]))
            for q in range(cursor, loops.START_COUNT):
                if available(day, q) and all((day, who, k) not in blocked
                                                 for who in (resource, host_resource) for k in range(q, q + loops.CELLS)):
                    sessions.append(loops.Session(row=row, start=q))
                    cursor = q + loops.CELLS
                    break
            else:
                break
        if len(sessions) == len(rows):
            body = loops.LoopEdit(version=version, sessions=sessions, booked=False)
            return await loops.edit(db, key, body, proposed_day=day)
    raise HTTPException(409, "No full timeline fits in the next ten working days. Check interviewer availability.")


async def remove_resources(resources):
    failed = False
    for function, token, args in reversed(resources):
        try:
            await asyncio.to_thread(function, token, **args)
        except Exception:
            failed = True
            logger.warning("External interview cleanup failed for %s", function.__name__)
    return failed


def cancellation_targets(loop):
    if not loop.booked:
        return loops.pending_cancellations(loop)
    targets = []
    for index, slot in enumerate(loop.sessions):
        if not (slot.get("zoomMeetingId") or slot.get("googleEventId") or slot.get("calendarIds")):
            continue
        # Only legacy bookings used the individual recruiter's credentials.
        host = slot.get("organizer") or owner_key("recruiter", slot.get("email") or "")
        for provider, field in (("zoom", "zoomMeetingId"), (CALENDAR, "googleEventId")):
            if slot.get(field):
                targets.append((index, dict(owner=host, provider=provider, id=str(slot[field]))))
        for owner, event_id in slot.get("calendarIds", {}).items():
            if event_id and owner != host and not owner.startswith("candidate:"):
                targets.append((index, dict(owner=owner, provider=CALENDAR, id=event_id)))
    return targets


def cancellation_reason(provider, exc):
    status = exc.status if isinstance(exc, ProviderHTTPError) else None
    code = exc.code if isinstance(exc, ProviderHTTPError) else None
    logger.warning("Interview cancellation pending for %s (%s, HTTP %s, provider code %s)",
                   provider, type(exc).__name__, status, code)
    if provider == "zoom" and code == 4711:
        return "Enable meeting:delete:meeting in Zoom Marketplace and reconnect Zoom in Settings."
    if status in (401, 403) or (provider == "zoom" and code == 124):
        return "Check deletion permissions and reconnect the original organizer account in Settings."
    if status == 429:
        return "Rate limit reached. Wait a few minutes before retrying."
    return "Retry cancellation or check the original organizer account."


async def reopen(db, loop, body):
    if not body.confirmCancellation:
        raise HTTPException(409, "Confirm cancellation before reopening this booking.")
    targets = cancellation_targets(loop)
    await db.commit()
    # Refreshing a grant may commit, so finish token lookups before locking the version.
    tokens = {}
    for _, item in targets:
        account = (item["owner"], item["provider"])
        if account not in tokens:
            try:
                tokens[account] = await account_token(db, *account)
            except HTTPException as exc:
                if exc.status_code != 409:
                    raise
                tokens[account] = None

    result = await loops.edit(db, loop.candidate_id, body, hold_reservations=True)
    # Unpublish and commit all outstanding targets before the first external delete.
    # A crash now retains the list and the reservations. Completed targets are removed
    # from the list after each call, including provider "already gone" responses.
    draft = deepcopy(loop.sessions)
    for index, item in targets:
        draft[index].setdefault("pendingCancellations", []).append(
            dict(item, reason="Awaiting cancellation."))
    for index, item in targets:
        provider = item["provider"]
        await checkpoint(db, loop, draft, "cancelling", index + 1, provider)
        token = tokens[item["owner"], provider]
        reason = None
        if not token:
            reason = "Reconnect the original organizer account in Settings."
        else:
            try:
                if provider == "zoom":
                    await asyncio.to_thread(zoom.delete_meeting, token, meeting_id=item["id"])
                else:
                    await asyncio.to_thread(google.delete_event, token, event_id=item["id"])
            except Exception as exc:
                reason = cancellation_reason(provider, exc)
        pending = draft[index]["pendingCancellations"]
        pending.pop(0)
        if reason:
            pending.append(dict(item, reason=reason))
        if not pending:
            del draft[index]["pendingCancellations"]
    loop.sessions = draft
    result["pendingCancellations"] = loops.cancellation_summary(loop)
    if not result["pendingCancellations"]:
        await db.execute(delete(InterviewReservationModel).where(
            InterviewReservationModel.candidate_id == loop.candidate_id))
    await db.commit()
    return result


async def check_owner(db, loop):
    version = await db.scalar(select(InterviewLoopModel.version).where(
        InterviewLoopModel.candidate_id == loop.candidate_id).with_for_update())
    if version != loop.version:
        raise HTTPException(409, "Booking ownership changed. Review provider records before retrying.")


async def checkpoint(db, loop, drafts, action, number, provider, events=()):
    # Provider calls never hold a database write transaction. Only a private draft
    # can have an operation marker. A previous process may have lost the response.
    await check_owner(db, loop)
    snapshot = deepcopy(drafts)
    snapshot[0]["operation"] = dict(action=action, session=number, provider=provider,
                                    timestamp=int(time.time()), eventIds=list(events))
    loop.booked = False
    loop.sessions = snapshot
    await db.commit()


def validate_zoom_settings(settings):
    """Check whether an assigned interviewer can enter without the Zoom host."""
    fixes = []
    if settings.get("waiting_room"):
        fixes.append("Turn off Zoom's Waiting Room for these meetings.")
    if settings.get("join_before_host") is False:
        fixes.append("Enable Allow participants to join before host.")
    if settings.get("use_pmi"):
        fixes.append("Use automatically generated meeting IDs instead of your Personal Meeting ID.")

    # Zoom can return the account default rather than the requested five minutes.
    # Zero means anytime. HireFlow enforces the narrower Start window itself.
    window = settings.get("jbh_time")
    if (not fixes and window is not None
            and str(window).strip() not in {"0", "5", "10", "15"}):
        fixes.append("Choose Anytime, 5, 10 or 15 minutes for Participants can join.")
    if fixes:
        detail = "Zoom blocked this booking. " + " ".join(fixes)
        logger.warning("%s", detail)
        raise HTTPException(409, detail)


def validated_link(meeting):
    link = meeting.get("join_url") or ""
    parsed = urlsplit(link)
    if parsed.scheme != "https" or not any((parsed.hostname or "") == domain or
            (parsed.hostname or "").endswith("." + domain) for domain in ("zoom.us", "zoom.com", "zoomgov.com")):
        raise HTTPException(409, "Zoom did not return a valid meeting link.")
    validate_zoom_settings(meeting.get("settings") or {})
    if meeting.get("password") and "pwd=" not in parsed.query:
        raise HTTPException(409, "Enable embedded passcodes in Zoom invitation links before booking.")
    return link


async def prepare_meeting(slot, day, title, token, organizer, host_resource):
    """Keep only the participant URL and ID, never Zoom's private host URL."""
    start = start_time(day, slot["start"])
    saved = slot.get("pendingZoom")
    if not saved:
        meeting = await asyncio.to_thread(
            zoom.create_scheduled_meeting, token, topic=f"{title} · {slot['type']} interview",
            start_time=start.strftime("%Y-%m-%dT%H:%M:%S"), duration_minutes=loops.MINUTES, timezone=loops.ZONE)
        # Record the ID even if Zoom overrode the requested meeting settings.
        saved = slot["pendingZoom"] = dict(id=str(meeting["id"]), organizer=organizer, host=host_resource)
    elif not saved.get("link"):
        try:
            meeting = await asyncio.to_thread(zoom.get_meeting, token, meeting_id=saved["id"])
            if (str(meeting["id"]) != saved["id"] or not meeting.get("settings")
                    or datetime.fromisoformat(meeting["start_time"].replace("Z", "+00:00")) != start
                    or meeting["duration"] != loops.MINUTES):
                raise ValueError("Meeting details changed")
        except Exception as exc:
            raise HTTPException(409, "Could not verify the saved meeting. Check its time and Zoom read "
                                     "permissions, or detach it before creating a replacement.") from exc
    if not saved.get("link"):
        try:
            saved["link"] = validated_link(meeting)
            saved.pop("issue", None)
        except HTTPException as exc:
            saved["issue"] = exc.detail
            raise
    confirmed = {k: v for k, v in slot.items() if k != "pendingZoom"}
    return dict(confirmed, organizer=organizer, zoomMeetingId=saved["id"], zoomJoinUrl=saved["link"],
                sessionKey=secrets.token_urlsafe(18))


async def publish_session(slot, day, title, tokens, resources):
    start = start_time(day, slot["start"])
    event = await asyncio.to_thread(
        google.insert_event, tokens[CALENDAR], summary=f"{title} · {slot['type']} with {slot['name']}",
        description=f"Join Zoom: {slot['zoomJoinUrl']}", start=start,
        end=start + DURATION, timezone_name=loops.ZONE)
    resources.append((google.delete_event, tokens[CALENDAR], {"event_id": event["id"]}))
    return dict(slot, googleEventId=event["id"])


async def save(db, key, body, admin_email, *, progress=lambda stage, current, total: None):
    loop = await db.get(InterviewLoopModel, key)
    if not loop or loop.version != body.version:
        raise HTTPException(409, "Refresh this timeline before saving.")
    operation = loops.operation(loop)
    if operation:
        if time.time() - operation["timestamp"] < 300 or not body.confirmRecovery or body.booked:
            raise HTTPException(409, "Provider operation in progress. Refresh after five minutes if interrupted.")
        from sqlalchemy import update
        snapshot = deepcopy(loop.sessions)
        snapshot[0].pop("operation")
        # The admin has checked any in-flight request and removed partial calendar events.
        # Keep known Zoom IDs and cancellation targets for the normal retry flows.
        changed = await db.execute(update(InterviewLoopModel).where(
            InterviewLoopModel.candidate_id == key, InterviewLoopModel.version == body.version,
            InterviewLoopModel.booked.is_(False)).values(sessions=snapshot, version=body.version+1))
        if not changed.rowcount:
            raise HTTPException(409, "Refresh the timeline before recovery.")
        if not any(slot.get("pendingCancellations") for slot in snapshot):
            await db.execute(delete(InterviewReservationModel).where(InterviewReservationModel.candidate_id == key))
        await db.commit()
        return (await loops.prepare(db, key, admin_email))["items"][0]
    if body.confirmRecovery:
        raise HTTPException(409, "There is no interrupted operation to recover.")
    pending = loops.pending_cancellations(loop)
    if body.confirmManualCancellation:
        if not pending or loop.booked or body.booked or body.confirmCancellation or body.detachZoom:
            raise HTTPException(409, "Only pending cancellations can be confirmed manually.")
        return await loops.edit(db, key, body)
    if pending:
        if body.booked or not body.confirmCancellation or body.detachZoom:
            raise HTTPException(409, "Finish cancelling the previous booking before changing the timeline.")
        return await reopen(db, loop, body)
    if body.detachZoom and (loop.booked or body.booked):
        raise HTTPException(409, "Only unbooked drafts can be detached.")
    if loop.booked:
        if body.booked:
            raise HTTPException(409, "Already booked. Reopen before editing.")
        return await reopen(db, loop, body)
    if not body.booked:
        return await loops.edit(db, key, body)
    progress("availability", 1, 1)
    loop, candidate, job, team = await context(db, key, body.version)
    if not candidate.email:
        raise HTTPException(409, "Add a candidate email before booking.")
    await db.commit()
    tokens, available, host_resource = await calendars(db, team, [s.row for s in body.sessions],
                                                        loop.day, loop.day, admin_email)
    if not all(available(loop.day, s.start) for s in body.sessions):
        raise HTTPException(409, "A session has passed or conflicts with Google Calendar. Check availability again.")
    organizer = owner_key("hr", admin_email)
    previous = loop.sessions
    for index, old in enumerate(previous):
        saved = old.get("pendingZoom")
        if not saved:
            continue
        requested = body.sessions[index]
        member = team[requested.row]
        if (saved["organizer"] != organizer or saved["host"] != host_resource
                or old["start"] != requested.start or old["email"] != member["email"]
                or old["type"] != member["type"]):
            raise HTTPException(409, "The organizer or timeline changed. Detach the saved meetings before rebooking.")
    result = await loops.edit(db, key, body, host_resource=host_resource)
    drafts = [dict(slot) for slot in loop.sessions]
    for slot, old in zip(drafts, previous):
        if old.get("pendingZoom"):
            slot["pendingZoom"] = dict(old["pendingZoom"])
    calendar_writes = []
    try:
        title = f"{job.title} · {candidate.candidate_name}"
        meetings, booked = [], []
        for index, slot in enumerate(drafts, 1):
            await checkpoint(db, loop, drafts, "booking", index, "zoom")
            progress("zoom", index, len(drafts))
            meetings.append(await prepare_meeting(slot, loop.day, title, tokens["zoom"], organizer, host_resource))
        for index, slot in enumerate(meetings, 1):
            await checkpoint(db, loop, drafts, "booking", index, CALENDAR, [row["googleEventId"] for row in booked])
            progress("calendar", index, len(meetings))
            booked.append(await publish_session(slot, loop.day, title, tokens, calendar_writes))
    except Exception as exc:
        progress("cleanup", 1, 1)
        # Ambiguous transport failures require provider reconciliation before retry.
        if isinstance(exc, (OSError, TimeoutError)) or isinstance(exc.__cause__, (OSError, TimeoutError)) and not hasattr(exc.__cause__, "code"):
            raise HTTPException(502, "Provider response lost. Check Zoom and Google Calendar before resuming.") from exc
        failed = await remove_resources(calendar_writes)
        detail = exc.detail if isinstance(exc, HTTPException) else (
            "Booking failed. Check Google Calendar permissions." if meetings and len(meetings) == len(drafts)
            else "Booking failed. Check the admin Zoom connection.")
        retained = sum("pendingZoom" in slot for slot in drafts)
        if retained:
            loop.booked = False
            loop.sessions = drafts
            await db.execute(delete(InterviewReservationModel).where(InterviewReservationModel.candidate_id == key))
            await db.commit()
            detail += " Zoom meetings saved in the draft. No invitations sent."
        else:
            loop.sessions = drafts
            loop.booked = False
            await db.execute(delete(InterviewReservationModel).where(InterviewReservationModel.candidate_id == key))
            await db.commit()
        if failed:
            detail += " Check Google Calendar for partial events before retrying."
        raise HTTPException(502, detail) from exc

    await check_owner(db, loop)
    loop.sessions = booked
    loop.booked = True
    queued = queue_loop_update(db, loop.version, candidate.candidate_name, job.title, loop.day,
                               loops.ZONE, booked, candidate_email=candidate.email, candidate_id=key,
                               job_id=job.id, admin_email=admin_email)
    try:
        await db.commit()
    except Exception as exc:
        await db.rollback()
        # Commit may have succeeded on the server even if the connection failed.
        raise HTTPException(502, "Could not confirm the booking. Zoom meetings and calendar events were kept. "
                                 "Refresh and check both accounts before retrying.") from exc
    result["notificationFailures"] = []
    for index, (mail_key, recipient) in enumerate(queued, 1):
        progress("email", index, len(queued))
        if not await deliver(db.bind, mail_key):
            result["notificationFailures"].append(recipient)
    return result
