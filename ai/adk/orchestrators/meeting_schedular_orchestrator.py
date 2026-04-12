from __future__ import annotations

import importlib
import json
import re
from uuid import uuid4

from ai.adk.agents.meeting_schedular import build_meeting_schedular_agent
from ai.config import get_google_api_key


class MeetingSchedularError(RuntimeError):
    pass


def _extract_json_block(text: str) -> str:
    text = text.strip()
    if text.startswith("{") and text.endswith("}"):
        return text
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if not match:
        raise MeetingSchedularError("Meeting Schedular response did not contain JSON")
    return match.group(0)


def pick_slot_with_adk(
    *,
    slots_iso: list[tuple[str, str]],
    candidate_name: str,
    job_role: str,
) -> int:
    """
    Use the Meeting Schedular ADK agent to pick a slot index.
    slots_iso: list of (start_iso, end_iso) in ISO-8601 UTC.
    Returns a valid index; defaults to 0 on failure.
    """
    if not slots_iso:
        return 0

    try:
        adk_runners = importlib.import_module("google.adk.runners")
        genai_types = importlib.import_module("google.genai.types")
    except ModuleNotFoundError as exc:
        raise MeetingSchedularError("google-adk dependencies are not installed") from exc

    api_key = get_google_api_key()
    if not api_key:
        raise MeetingSchedularError("GOOGLE_API_KEY (or GEMINI_API_KEY) is not configured")

    import os

    os.environ["GOOGLE_API_KEY"] = api_key

    lines = [
        "Choose the best interview slot index (0-based) from the options below.",
        f"Candidate: {candidate_name}",
        f"Role: {job_role}",
        "",
        "Free slots:",
    ]
    for i, (s, e) in enumerate(slots_iso):
        lines.append(f"{i}. start={s} end={e} (UTC)")

    prompt = "\n".join(lines)

    try:
        agent = build_meeting_schedular_agent()
        app_name = "recruitment_meeting_schedular"
        in_memory_runner_cls = getattr(adk_runners, "InMemoryRunner")
        runner = in_memory_runner_cls(agent=agent, app_name=app_name)

        user_id = "meeting_schedular_service"
        session_id = f"meet_{uuid4().hex[:12]}"

        runner.session_service.create_session_sync(app_name=app_name, user_id=user_id, session_id=session_id)

        message = genai_types.Content(role="user", parts=[genai_types.Part.from_text(text=prompt)])

        text_parts: list[str] = []
        for event in runner.run(user_id=user_id, session_id=session_id, new_message=message):
            if event.author == "user" or not event.content or not event.content.parts:
                continue
            text = "".join(part.text or "" for part in event.content.parts)
            if text:
                text_parts.append(text)
    except MeetingSchedularError:
        raise
    except Exception as exc:
        raise MeetingSchedularError(f"ADK Meeting Schedular failed: {exc}") from exc

    if not text_parts:
        return 0

    raw_text = "\n".join(text_parts)
    try:
        data = json.loads(_extract_json_block(raw_text))
    except json.JSONDecodeError:
        return 0

    idx = data.get("slot_index")
    if isinstance(idx, bool):
        return 0
    if isinstance(idx, (int, float)):
        i = int(idx)
        if 0 <= i < len(slots_iso):
            return i
    return 0
