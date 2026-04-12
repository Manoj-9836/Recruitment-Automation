from __future__ import annotations

from typing import Any

from app.utils.json_http import http_void_request, json_request


def create_scheduled_meeting(
    access_token: str,
    *,
    topic: str,
    start_time: str,
    duration_minutes: int,
    timezone: str,
) -> dict[str, Any]:
    """
    Create a Zoom scheduled meeting.
    start_time: Zoom expects local time string for the given timezone (e.g. 2025-03-25T15:00:00).
    """
    url = "https://api.zoom.us/v2/users/me/meetings"
    body = {
        "topic": topic,
        "type": 2,
        "start_time": start_time,
        "duration": duration_minutes,
        "timezone": timezone,
        "settings": {
            "join_before_host": True,
            "waiting_room": False,
        },
    }
    return json_request(
        "POST",
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        body=body,
        timeout=30.0,
    )


def update_meeting(
    access_token: str,
    *,
    meeting_id: str,
    start_time: str,
    duration_minutes: int,
    timezone: str,
) -> None:
    url = f"https://api.zoom.us/v2/meetings/{meeting_id}"
    body = {
        "start_time": start_time,
        "duration": duration_minutes,
        "timezone": timezone,
    }
    json_request(
        "PATCH",
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        body=body,
        timeout=30.0,
    )


def delete_meeting(access_token: str, *, meeting_id: str) -> None:
    """Delete a scheduled Zoom meeting by numeric meeting id."""
    from urllib.parse import quote

    mid = quote(str(meeting_id), safe="")
    url = f"https://api.zoom.us/v2/meetings/{mid}"
    http_void_request(
        "DELETE",
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=30.0,
    )


def to_zoom_start_time(dt_utc, tz_name: str) -> tuple[str, str]:
    """Convert UTC datetime to Zoom start_time string and IANA timezone name."""
    from zoneinfo import ZoneInfo

    if tz_name.upper() == "UTC":
        z = ZoneInfo("UTC")
        local = dt_utc.astimezone(z)
        return local.strftime("%Y-%m-%dT%H:%M:%S"), "UTC"

    z = ZoneInfo(tz_name)
    local = dt_utc.astimezone(z)
    return local.strftime("%Y-%m-%dT%H:%M:%S"), tz_name
