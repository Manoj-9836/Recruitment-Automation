from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

OPENROUTER_DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free"
OPENROUTER_FALLBACK_DEFAULT_MODELS = ("openrouter/free",)
OPENROUTER_DEFAULT_TIMEOUT_SECONDS = 90.0


def _load_env_file(path: Path) -> None:
    if not path.exists():
        return

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue

        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")

        if key and key not in os.environ:
            os.environ[key] = value


@lru_cache
def load_ai_environment() -> None:
    ai_root = Path(__file__).resolve().parent
    _load_env_file(ai_root / ".env")


def get_adk_model() -> str:
    load_ai_environment()
    return os.getenv("ADK_MODEL", os.getenv("GEMINI_MODEL", "gemini-2.5-flash"))


def get_google_api_key() -> str:
    load_ai_environment()
    key = (os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY") or "").strip()
    if key and "GOOGLE_API_KEY" not in os.environ:
        os.environ["GOOGLE_API_KEY"] = key
    return key


def get_gemini_model() -> str:
    return get_adk_model()


def get_gemini_api_key() -> str:
    return get_google_api_key()


def get_openrouter_api_key() -> str:
    load_ai_environment()
    return (os.getenv("OPENROUTER_API_KEY") or "").strip()


def get_openrouter_model() -> str:
    load_ai_environment()
    model = (os.getenv("OPENROUTER_MODEL") or "").strip()
    return model or OPENROUTER_DEFAULT_MODEL


def get_openrouter_fallback_models() -> list[str]:
    load_ai_environment()
    raw = os.getenv("OPENROUTER_FALLBACK_MODELS")
    if raw is None:
        candidates = list(OPENROUTER_FALLBACK_DEFAULT_MODELS)
    else:
        candidates = [item.strip() for item in raw.split(",") if item.strip()]
    primary = get_openrouter_model()
    deduped: list[str] = []
    for model in candidates:
        if model != primary and model not in deduped:
            deduped.append(model)
    return deduped


def get_openrouter_timeout_seconds() -> float:
    load_ai_environment()
    raw = (os.getenv("OPENROUTER_TIMEOUT_SECONDS") or "").strip()
    if not raw:
        return OPENROUTER_DEFAULT_TIMEOUT_SECONDS
    try:
        value = float(raw)
        return value if value > 0 else OPENROUTER_DEFAULT_TIMEOUT_SECONDS
    except ValueError:
        return OPENROUTER_DEFAULT_TIMEOUT_SECONDS

