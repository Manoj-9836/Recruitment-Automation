from __future__ import annotations

from ai.config import get_adk_model

try:
    from google.adk.agents.llm_agent import Agent
except ModuleNotFoundError as exc:  # pragma: no cover - dependency-gated import
    Agent = None  # type: ignore[assignment]
    _IMPORT_ERROR: Exception | None = exc
else:
    _IMPORT_ERROR = None


def build_meeting_schedular_agent() -> "Agent":
    """Google ADK agent: Meeting Schedular — selects interview slots from structured options."""
    if _IMPORT_ERROR is not None or Agent is None:
        raise RuntimeError(
            "google-adk is not installed. Install dependencies to enable Meeting Schedular."
        )

    return Agent(
        model=get_adk_model(),
        name="meeting_schedular",
        description=(
            "Meeting Schedular: chooses the best interview time from a list of free slots "
            "for HR and candidate context."
        ),
        instruction=(
            "You are Meeting Schedular, an assistant that picks exactly one interview time "
            "from a numbered list of free slots. "
            "Prefer business-appropriate times (mid-morning or early afternoon when possible). "
            "Always respond with strictly valid JSON only, no markdown: "
            '{"slot_index": <0-based integer>, "reason": "<short string>"}'
        ),
    )
