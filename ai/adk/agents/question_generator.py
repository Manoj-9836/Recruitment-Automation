from __future__ import annotations

from ai.config import get_adk_model

try:
    from google.adk.agents.llm_agent import Agent
except ModuleNotFoundError as exc:
    Agent = None  # type: ignore[assignment]
    _IMPORT_ERROR: Exception | None = exc
else:
    _IMPORT_ERROR = None


def build_question_generator_agent() -> "Agent":
    if _IMPORT_ERROR is not None or Agent is None:
        raise RuntimeError("google-adk is not installed.")

    return Agent(
        model=get_adk_model(),
        name="interview_question_generator_agent",
        description="Generates strict JSON formatted multiple-choice interview questions based on Job Descriptions.",
        instruction=(
            "You are an expert technical interviewer and HR specialist. "
            "Your task is to generate relevant, challenging, and fair multiple-choice questions "
            "based exclusively on the provided Job Description and the specified Interview Round topic. "
            "Always return strictly valid JSON, no markdown code blocks outside of the JSON array, no prose. "
            "Ensure the correctOptionIndex is a zero-based integer corresponding to the correct answer. "
        ),
    )
