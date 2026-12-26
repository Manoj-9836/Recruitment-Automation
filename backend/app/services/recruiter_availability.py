from datetime import date, datetime, time, timedelta
from math import ceil, floor
from uuid import uuid4
from zoneinfo import ZoneInfo

from app.db.models.recruitment import (
    RecruiterAvailabilityModel,
    RecruiterAvailabilityNotificationModel,
)


def minutes_from_time(value: time) -> int:
    return value.hour * 60 + value.minute


def serialize_availability(item: RecruiterAvailabilityModel) -> dict:
    return {
        "id": item.id,
        "kind": item.kind,
        "day": item.day,
        "weekday": item.weekday,
        "startTime": f"{item.start_minute // 60:02d}:{item.start_minute % 60:02d}",
        "endTime": f"{item.end_minute // 60:02d}:{item.end_minute % 60:02d}",
        "timezone": item.timezone,
        "label": item.label,
        "updatedAt": item.updated_at.isoformat(),
    }


def add_availability_notification(db, email: str, action: str, label: str) -> None:
    db.add(
        RecruiterAvailabilityNotificationModel(
            id=str(uuid4()),
            email=email,
            action=action,
            label=label,
        )
    )


def expand_busy_time(item, *, plan_day: str, display_timezone: str, resource: int) -> list[dict]:
    target_day = date.fromisoformat(plan_day)
    target_zone = ZoneInfo(display_timezone)
    source_zone = ZoneInfo(item.timezone)
    visible_start = datetime.combine(target_day, time(9), target_zone)
    visible_end = datetime.combine(target_day, time(17, 30), target_zone)
    expanded = []

    for offset in (-1, 0, 1):
        source_day = target_day + timedelta(days=offset)
        if item.kind == "once":
            if source_day.isoformat() != item.day:
                continue
        elif source_day.weekday() != item.weekday:
            continue

        start = datetime.combine(
            source_day,
            time(item.start_minute // 60, item.start_minute % 60),
            source_zone,
        ).astimezone(target_zone)
        end = datetime.combine(
            source_day,
            time(item.end_minute // 60, item.end_minute % 60),
            source_zone,
        ).astimezone(target_zone)
        clipped_start = max(start, visible_start)
        clipped_end = min(end, visible_end)
        if clipped_start >= clipped_end:
            continue

        start_slot = max(0, floor((clipped_start - visible_start).total_seconds() / 900))
        end_slot = min(34, ceil((clipped_end - visible_start).total_seconds() / 900))
        if end_slot > start_slot:
            expanded.append(
                {
                    "day": plan_day,
                    "resource": resource,
                    "start": start_slot,
                    "length": end_slot - start_slot,
                    "label": item.label,
                }
            )
    return expanded
