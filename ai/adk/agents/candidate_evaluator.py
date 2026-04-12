from __future__ import annotations

from ai.config import get_adk_model

try:
    from google.adk.agents.llm_agent import Agent
except ModuleNotFoundError as exc:  # pragma: no cover - dependency-gated import
    Agent = None  # type: ignore[assignment]
    _IMPORT_ERROR: Exception | None = exc
else:
    _IMPORT_ERROR = None


def build_candidate_evaluator_agent() -> "Agent":
    if _IMPORT_ERROR is not None or Agent is None:
        raise RuntimeError("google-adk is not installed. Install backend dependencies to enable ADK orchestration.")

    return Agent(
        model=get_adk_model(),
        name="candidate_evaluator_agent",
        description="Evaluates candidate-job fit and returns strict JSON output for ATS processing.",
        instruction=(
            "You are a recruitment evaluator. Always return strictly valid JSON, no markdown or prose. "
            "Respect the exact schema requested by the user prompt. "
            "Keep numeric values bounded to 0-100 where applicable."
        ),
    )
