from __future__ import annotations

import secrets
import string
from typing import Any

from app.utils.json_http import ProviderHTTPError, http_void_request, json_request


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
        "password": "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(10)),
        "settings": {
            "use_pmi": False,
            "jbh_time": 5,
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


def get_meeting(access_token: str, *, meeting_id: str) -> dict[str, Any]:
    """Recheck a retained meeting after its settings have been corrected in Zoom."""
    if not meeting_id.isdecimal():
        raise ValueError("Unexpected Zoom meeting ID")
    return json_request("GET", f"https://api.zoom.us/v2/meetings/{meeting_id}",
                        headers={"Authorization": f"Bearer {access_token}"}, timeout=30.0)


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
    try:
        http_void_request(
            "DELETE",
            url,
            headers={"Authorization": f"Bearer {access_token}"},
            ignore_status=(404, 410),
            timeout=30.0,
        )
    except ProviderHTTPError as exc:
        # A previous cancellation may already have removed this meeting.
        if exc.status != 400 or exc.code != 3001:
            raise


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
