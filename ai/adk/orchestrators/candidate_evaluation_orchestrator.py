from __future__ import annotations

import json
import importlib
import re
from uuid import uuid4

from ai.adk.agents.candidate_evaluator import build_candidate_evaluator_agent
from ai.config import get_google_api_key
from ai.models.recruitment import CandidateEvaluationResult, EvaluatedProject


class ADKOrchestratorError(RuntimeError):
    pass


def _to_score(value: object, default: int = 0) -> int:
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return int(max(0, min(100, round(float(value)))))
    if isinstance(value, str):
        match = re.search(r"-?\d+(?:\.\d+)?", value)
        if match:
            parsed = float(match.group(0))
            return int(max(0, min(100, round(parsed))))
    return default


def _extract_json_block(text: str) -> str:
    text = text.strip()
    if text.startswith("{") and text.endswith("}"):
        return text

    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if not match:
        raise ADKOrchestratorError("ADK agent response did not contain JSON")
    return match.group(0)


def _normalize_result(raw: dict) -> CandidateEvaluationResult:
    normalized_projects: list[EvaluatedProject] = []
    for index, item in enumerate(raw.get("projects", []), start=1):
        if not isinstance(item, dict):
            continue

        name = str(item.get("name") or item.get("title") or f"Project {index}").strip()
        impact = str(item.get("impact") or item.get("description") or "Project impact not specified.").strip()
        link_value = item.get("link") or item.get("url")
        link = str(link_value).strip() if link_value else None

        tech_raw = item.get("techStack") or item.get("technologies") or item.get("stack") or []
        if isinstance(tech_raw, str):
            tech_stack = [tok.strip() for tok in re.split(r",|/|\|", tech_raw) if tok.strip()]
        elif isinstance(tech_raw, list):
            tech_stack = [str(tok).strip() for tok in tech_raw if str(tok).strip()]
        else:
            tech_stack = []

        normalized_projects.append(
            EvaluatedProject(
                name=name,
                techStack=tech_stack[:10],
                impact=impact,
                link=link,
            )
        )

    raw_project_urls = raw.get("project_urls", [])
    if isinstance(raw_project_urls, str):
        normalized_project_urls = [u.strip() for u in re.split(r",|\n", raw_project_urls) if u.strip()]
    elif isinstance(raw_project_urls, list):
        normalized_project_urls = [str(u).strip() for u in raw_project_urls if str(u).strip()]
    else:
        normalized_project_urls = []

    for project in normalized_projects:
        if project.link:
            normalized_project_urls.append(project.link)

    deduped_project_urls: list[str] = []
    seen_urls: set[str] = set()
    for url in normalized_project_urls:
        key = url.lower().rstrip("/")
        if key in seen_urls:
            continue
        seen_urls.add(key)
        deduped_project_urls.append(url)

    linkedin_url = raw.get("linkedin_url")
    github_url = raw.get("github_url")
    portfolio_url = raw.get("portfolio_url")

    return CandidateEvaluationResult(
        ats_score=_to_score(raw.get("ats_score", 0), default=0),
        suitability=_to_score(raw.get("suitability", raw.get("ats_score", 0)), default=0),
        extracted_skills=[str(item).strip() for item in raw.get("extracted_skills", []) if str(item).strip()],
        certifications=[str(item).strip() for item in raw.get("certifications", []) if str(item).strip()],
        achievements=[str(item).strip() for item in raw.get("achievements", []) if str(item).strip()],
        projects=normalized_projects,
        linkedin_url=str(linkedin_url).strip() if linkedin_url else None,
        github_url=str(github_url).strip() if github_url else None,
        portfolio_url=str(portfolio_url).strip() if portfolio_url else None,
        project_urls=deduped_project_urls[:8],
        professional_summary=str(raw.get("professional_summary", "")).strip(),
        experience_summary=str(raw.get("experience_summary", "")).strip(),
    )


def evaluate_with_adk(prompt: str) -> CandidateEvaluationResult:
    try:
        adk_runners = importlib.import_module("google.adk.runners")
        genai_types = importlib.import_module("google.genai.types")
    except ModuleNotFoundError as exc:
        raise ADKOrchestratorError("google-adk dependencies are not installed") from exc

    api_key = get_google_api_key()
    if not api_key:
        raise ADKOrchestratorError("GOOGLE_API_KEY (or GEMINI_API_KEY) is not configured")

    # ADK reads GOOGLE_API_KEY for Gemini-backed models.
    import os

    os.environ["GOOGLE_API_KEY"] = api_key

    try:
        agent = build_candidate_evaluator_agent()
        app_name = "recruitment_automation"
        in_memory_runner_cls = getattr(adk_runners, "InMemoryRunner")
        runner = in_memory_runner_cls(agent=agent, app_name=app_name)

        user_id = "recruitment_service"
        session_id = f"candidate_eval_{uuid4().hex[:12]}"

        # ADK runner expects the session to exist before run().
        runner.session_service.create_session_sync(app_name=app_name, user_id=user_id, session_id=session_id)

        message = genai_types.Content(role="user", parts=[genai_types.Part.from_text(text=prompt)])

        text_parts: list[str] = []
        for event in runner.run(user_id=user_id, session_id=session_id, new_message=message):
            if event.author == "user" or not event.content or not event.content.parts:
                continue
            text = "".join(part.text or "" for part in event.content.parts)
            if text:
                text_parts.append(text)
    except ADKOrchestratorError:
        raise
    except Exception as exc:
        raise ADKOrchestratorError(f"ADK execution failed: {exc}") from exc

    if not text_parts:
        raise ADKOrchestratorError("ADK returned empty content")

    raw_text = "\n".join(text_parts)
    try:
        result_json = json.loads(_extract_json_block(raw_text))
    except json.JSONDecodeError as exc:
        raise ADKOrchestratorError("ADK response did not contain valid JSON") from exc

    return _normalize_result(result_json)
