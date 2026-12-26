from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from app.utils.json_http import http_void_request, json_request


def fetch_freebusy(
    access_token: str,
    *,
    time_min: datetime,
    time_max: datetime,
) -> dict[str, Any]:
    url = "https://www.googleapis.com/calendar/v3/freeBusy"
    body = {
        "timeMin": time_min.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        "timeMax": time_max.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        "items": [{"id": "primary"}],
    }
    return json_request(
        "POST",
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        body=body,
        timeout=30.0,
    )


def insert_event(
    access_token: str,
    *,
    summary: str,
    description: str,
    start: datetime,
    end: datetime,
    timezone_name: str,
) -> dict[str, Any]:
    url = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
    body = {
        "summary": summary,
        "description": description,
        "start": {
            "dateTime": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "timeZone": timezone_name,
        },
        "end": {
            "dateTime": end.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "timeZone": timezone_name,
        },
    }
    return json_request(
        "POST",
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        body=body,
        timeout=30.0,
    )


def patch_event(
    access_token: str,
    *,
    event_id: str,
    summary: str,
    description: str,
    start: datetime,
    end: datetime,
    timezone_name: str,
) -> dict[str, Any]:
    from urllib.parse import quote

    eid = quote(event_id, safe="")
    url = f"https://www.googleapis.com/calendar/v3/calendars/primary/events/{eid}"
    body = {
        "summary": summary,
        "description": description,
        "start": {
            "dateTime": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "timeZone": timezone_name,
        },
        "end": {
            "dateTime": end.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "timeZone": timezone_name,
        },
    }
    return json_request(
        "PATCH",
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        body=body,
        timeout=30.0,
    )


def delete_event(access_token: str, *, event_id: str) -> None:
    from urllib.parse import quote

    eid = quote(event_id, safe="")
    url = f"https://www.googleapis.com/calendar/v3/calendars/primary/events/{eid}"
    http_void_request(
        "DELETE",
        url,
        ignore_status=(404, 410),
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=30.0,
    )


def parse_busy_intervals(freebusy: dict[str, Any]) -> list[tuple[datetime, datetime]]:
    """Return list of (start, end) UTC busy ranges from freeBusy response."""
    calendars = freebusy.get("calendars") or {}
    primary = calendars.get("primary") or {}
    busy_list = primary.get("busy") or []
    out: list[tuple[datetime, datetime]] = []
    for block in busy_list:
        s = block.get("start")
        e = block.get("end")
        if not isinstance(s, str) or not isinstance(e, str):
            continue
        sdt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        edt = datetime.fromisoformat(e.replace("Z", "+00:00"))
        out.append((sdt, edt))
    return sorted(out, key=lambda x: x[0])


def utc_range(days: int = 14) -> tuple[datetime, datetime]:
    now = datetime.now(timezone.utc)
    return now, now + timedelta(days=days)
