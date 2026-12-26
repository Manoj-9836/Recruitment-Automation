from __future__ import annotations

import json
import threading
from collections import deque
import logging
import re
import time
from http.client import IncompleteRead
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from ai.config import (
    get_openrouter_api_key,
    get_openrouter_fallback_models,
    get_openrouter_model,
    get_openrouter_timeout_seconds,
)
from ai.models.recruitment import CandidateEvaluationResult, EvaluatedProject

logger = logging.getLogger(__name__)
_TRANSIENT_HTTP_CODES = {408, 429, 500, 502, 503, 504}
_COMPAT_HTTP_CODES = {400, 422}
_AUTH_HTTP_CODES = {401, 403}


class OpenRouterError(RuntimeError):
    pass


def _to_score(value: object, default: int | None = 0) -> int | None:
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


def _strip_markdown_fences(text: str) -> str:
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(.*?)```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        return fence_match.group(1).strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    return cleaned.strip()


def _extract_json_block(text: str) -> dict:
    cleaned = _strip_markdown_fences(text)
    if not cleaned:
        raise OpenRouterError("OpenRouter response did not contain JSON")

    for candidate in (cleaned, re.sub(r",\s*([\]}])", r"\1", cleaned)):
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    decoder = json.JSONDecoder()
    saw_brace = False
    for index, char in enumerate(cleaned):
        if char != "{":
            continue
        saw_brace = True
        try:
            parsed, _ = decoder.raw_decode(cleaned, index)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue

    if not saw_brace:
        raise OpenRouterError("OpenRouter response did not contain JSON")

    # Last attempt for trailing commas inside an embedded JSON block
    match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
    if match:
        repaired = re.sub(r",\s*([\]}])", r"\1", match.group(0))
        try:
            parsed = json.loads(repaired)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            raise OpenRouterError("OpenRouter response did not contain valid JSON") from exc

    raise OpenRouterError("OpenRouter response did not contain valid JSON")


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
    # Malformed/out-of-range responses must never become a low-score rejection.
    value = raw.get("ats_score")
    if isinstance(value, str):
        value = value.strip().removesuffix("%")
        if not re.fullmatch(r"[0-9]{1,3}(?:[.][0-9]+)?", value):
            raise ValueError("Invalid ATS score")
        value = float(value)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 100:
        raise ValueError("Invalid ATS score")
    ats_score = round(value)
    suitability = _to_score(raw.get("suitability", ats_score), default=ats_score)
    if suitability is None:
        suitability = ats_score

    return CandidateEvaluationResult(
        ats_score=ats_score,
        suitability=suitability,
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


def _retry_delay(deadline, attempt, headers=None):
    import random
    hint = (headers or {}).get("Retry-After", "")
    wait = int(hint) if hint.isdecimal() and len(hint) < 8 else 0
    delay = max(wait, random.uniform(0.5, 1.5) * 2 ** attempt)
    if delay >= deadline - time.monotonic():
        raise OpenRouterError("Retry exceeds provider time budget")
    time.sleep(delay)


class ProviderBudget:
    """Bound all OpenRouter calls in this API process, including retries."""
    def __init__(self, requests_per_minute=120):
        self.limit = requests_per_minute
        self.calls = deque()
        self.lock = threading.Lock()
        self.failures = 0
        self.resume = 0

    def admit(self):
        with self.lock:
            now = time.perf_counter()
            while self.calls and self.calls[0] <= now - 60:
                self.calls.popleft()
            if now < self.resume or len(self.calls) >= self.limit:
                raise OpenRouterError("Provider temporarily busy. Retry later.")
            self.calls.append(now)

    def result(self, failed):
        with self.lock:
            self.failures = self.failures + 1 if failed else 0
            if self.failures >= 8:
                self.resume = time.perf_counter() + 30
                self.failures = 0


_budget = ProviderBudget()
_admission = None


def set_admission(callback):
    global _admission
    _admission = callback


def _post_openrouter_completion(
    *,
    api_key: str,
    model: str,
    prompt: str,
    max_tokens: int | None,
    timeout: float,
    use_response_format: bool,
) -> dict:
    body: dict[str, object] = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.1,
    }
    if use_response_format:
        body["response_format"] = {"type": "json_object"}
    if max_tokens is not None:
        body["max_tokens"] = max_tokens

    request = Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    _budget.admit()
    if _admission:
        _admission(len(prompt.encode()) + (max_tokens or 8192))
    try:
        with urlopen(request, timeout=timeout) as response:
            raw_bytes = response.read(2_000_001)
            if len(raw_bytes) > 2_000_000:
                raise OpenRouterError("Provider response exceeded safety limit")
    except HTTPError as exc:
        if exc.code in _TRANSIENT_HTTP_CODES:
            _budget.result(True)
        raise
    except (OSError, IncompleteRead):
        _budget.result(True)
        raise
    except ValueError as exc:
        raise EOFError("Closed response stream") from exc
    _budget.result(False)
    if not raw_bytes:
        raise EOFError("Empty HTTP body")
    response_data = json.loads(raw_bytes.decode("utf-8"))
    try:
        content = response_data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise OpenRouterError("OpenRouter response did not contain a completion") from exc
    if not isinstance(content, str) or not content.strip():
        raise OpenRouterError("OpenRouter returned empty content")
    try:
        return _extract_json_block(content)
    except OpenRouterError:
        logger.warning("OpenRouter returned invalid JSON for model=%s", model)
        raise


def request_openrouter_json(
    prompt: str, *, max_tokens: int | None = None, time_budget: float | None = None,
) -> dict:
    api_key = get_openrouter_api_key()
    if not api_key:
        raise OpenRouterError("OPENROUTER_API_KEY is not configured")

    primary_model = get_openrouter_model()
    models = [primary_model, *get_openrouter_fallback_models()]
    timeout = get_openrouter_timeout_seconds()
    deadline = time.monotonic() + min(180, time_budget if time_budget is not None else 120)
    max_attempts_per_model = 2
    last_error: OpenRouterError | None = None

    for model in models:
        use_response_format = True
        for attempt in range(max_attempts_per_model):
            remaining = min(timeout, deadline - time.monotonic())
            if remaining <= 0:
                raise OpenRouterError("OpenRouter request timed out")
            try:
                return _post_openrouter_completion(
                    api_key=api_key,
                    model=model,
                    prompt=prompt,
                    max_tokens=max_tokens,
                    timeout=remaining,
                    use_response_format=use_response_format,
                )
            except (EOFError, IncompleteRead):
                if last_error is None:
                    last_error = OpenRouterError("OpenRouter returned an incomplete response")
                break
            except HTTPError as exc:
                logger.warning(
                    "OpenRouter HTTP %s for model=%s (attempt %d/%d): %s",
                    exc.code,
                    model,
                    attempt + 1,
                    max_attempts_per_model,
                    "provider error",
                )
                last_error = OpenRouterError(f"OpenRouter returned HTTP {exc.code}")
                if exc.code in _AUTH_HTTP_CODES:
                    raise last_error from exc
                if exc.code in _COMPAT_HTTP_CODES and use_response_format:
                    use_response_format = False
                    continue
                if exc.code in _TRANSIENT_HTTP_CODES and attempt + 1 < max_attempts_per_model:
                    _retry_delay(deadline, attempt, getattr(exc, "headers", None))
                    continue
                break
            except (URLError, TimeoutError, OSError) as exc:
                logger.warning(
                    "OpenRouter network/timeout error for model=%s (attempt %d/%d): %s",
                    model,
                    attempt + 1,
                    max_attempts_per_model,
                    type(exc).__name__,
                )
                last_error = OpenRouterError("Could not reach OpenRouter")
                if attempt + 1 < max_attempts_per_model:
                    _retry_delay(deadline, attempt, getattr(exc, "headers", None))
                    continue
                break
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                logger.warning(
                    "OpenRouter invalid response payload for model=%s (attempt %d/%d): %s",
                    model,
                    attempt + 1,
                    max_attempts_per_model,
                    type(exc).__name__,
                )
                last_error = OpenRouterError("OpenRouter returned an invalid response")
                break
            except OpenRouterError as exc:
                last_error = exc
                if attempt + 1 < max_attempts_per_model:
                    continue
                break

    if last_error is not None:
        raise last_error
    raise OpenRouterError("Could not reach OpenRouter")


def evaluate_with_openrouter(prompt: str) -> CandidateEvaluationResult:
    try:
        return _normalize_result(request_openrouter_json(prompt))
    except (TypeError, ValueError) as exc:
        raise OpenRouterError("OpenRouter response did not match the candidate evaluation schema") from exc
