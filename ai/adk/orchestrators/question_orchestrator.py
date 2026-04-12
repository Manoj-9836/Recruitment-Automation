from __future__ import annotations

import importlib
import json
import logging
import re
import asyncio
from uuid import uuid4

from ai.adk.agents.question_generator import build_question_generator_agent
from ai.config import get_google_api_key
from ai.models.recruitment import InterviewQuestionList

logger = logging.getLogger(__name__)


class QuestionOrchestratorError(RuntimeError):
    pass


# ─────────────────────────────────────────────
# CLEAN JSON STRING
# ─────────────────────────────────────────────
def _clean_json_string(text: str) -> str:
    # Remove trailing commas before closing brackets
    text = re.sub(r",\s*([\]}])", r"\1", text)
    return text


# ─────────────────────────────────────────────
# EXTRACT JSON BLOCK
# ─────────────────────────────────────────────
def _extract_json_block(text: str) -> str:
    text = text.strip()

    # Remove markdown wrappers
    if text.startswith("```json"):
        text = text[7:]
    if text.startswith("```"):
        text = text[3:]
    if text.endswith("```"):
        text = text[:-3]

    text = text.strip()

    start_idx = None
    stack = []

    for idx, char in enumerate(text):
        if char in "[{":
            if start_idx is None:
                start_idx = idx
            stack.append(char)

        elif char in "]}":
            if stack:
                open_bracket = stack.pop()

                if (
                    (open_bracket == "[" and char != "]")
                    or (open_bracket == "{" and char != "}")
                ):
                    raise QuestionOrchestratorError(
                        "Mismatched brackets in LLM output"
                    )

                if not stack:
                    return text[start_idx : idx + 1]

    # Stack not fully closed — return what we have so the repair logic can fix it
    if start_idx is not None and stack:
        return text[start_idx:]

    raise QuestionOrchestratorError(
        "No valid JSON block found in LLM output"
    )


# ─────────────────────────────────────────────
# REPAIR TRUNCATED JSON
# Handles mid-string truncation, not just missing brackets
# ─────────────────────────────────────────────
def _repair_truncated_json(text: str) -> str:
    """
    Attempt to salvage a JSON array that was cut off mid-stream.
    Strategy: truncate to the last fully-closed object, then close the array.
    """
    # Find the last complete object by scanning for top-level closing braces
    depth = 0
    last_complete_obj_end = -1
    in_string = False
    escape_next = False
    array_started = False

    for i, ch in enumerate(text):
        if escape_next:
            escape_next = False
            continue

        if ch == "\\" and in_string:
            escape_next = True
            continue

        if ch == '"' and not escape_next:
            in_string = not in_string
            continue

        if in_string:
            continue

        if ch == "[" and depth == 0:
            array_started = True
            depth += 1
        elif ch in "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if array_started and depth == 1:
                # We just closed a top-level object inside the array
                last_complete_obj_end = i
        elif ch == "]" and depth == 1:
            # Array closed cleanly — no repair needed
            return text

    if last_complete_obj_end == -1:
        raise QuestionOrchestratorError("Could not find any complete JSON object in output")

    # Slice to last complete object and close the array
    repaired = text[: last_complete_obj_end + 1] + "\n]"
    return repaired


# ─────────────────────────────────────────────
# SAFE JSON PARSER
# ─────────────────────────────────────────────
def _safe_parse_json(raw_text: str):
    # Attempt 1: clean parse
    try:
        extracted = _extract_json_block(raw_text)
        extracted = _clean_json_string(extracted)
        return json.loads(extracted)
    except (QuestionOrchestratorError, json.JSONDecodeError):
        pass

    # Attempt 2: repair truncated JSON (handles mid-string cutoffs)
    try:
        extracted = _extract_json_block(raw_text)
        repaired = _repair_truncated_json(extracted)
        repaired = _clean_json_string(repaired)
        return json.loads(repaired)
    except (QuestionOrchestratorError, json.JSONDecodeError):
        pass

    # Attempt 3: regex fallback on the raw text
    try:
        match = re.search(r"\[\s*\{.*\}\s*\]", raw_text, re.DOTALL)
        if match:
            cleaned = _clean_json_string(match.group())
            return json.loads(cleaned)
    except (json.JSONDecodeError, Exception):
        pass

    raise QuestionOrchestratorError(
        f"Invalid JSON from ADK — could not parse after all repair attempts.\n"
        f"Raw output (first 500 chars):\n{raw_text[:500]}"
    )


# ─────────────────────────────────────────────
# NORMALIZATION LOGIC
# ─────────────────────────────────────────────
def _normalize_question_list(result_json) -> InterviewQuestionList:
    # Handle common LLM hallucinated keys and type mismatches
    if isinstance(result_json, dict):
        if "InterviewQuestionList" in result_json:
            result_json = result_json["InterviewQuestionList"]
        
        if "questions" in result_json:
            questions = result_json["questions"]
        elif "items" in result_json:
            questions = result_json["items"]
        else:
            questions = None

        if questions and isinstance(questions, list):
            for q in questions:
                if not isinstance(q, dict):
                    continue
                # Ensure each question has an id
                if "id" not in q or not q.get("id"):
                    q["id"] = f"q-{uuid4().hex[:12]}"
                # Ensure a type (default to mcq)
                if "type" not in q or not q.get("type"):
                    q["type"] = "mcq"
                # Fix MCQ optionCorrectIndex vs correctOptionIndex
                if "optionCorrectIndex" in q:
                    q["correctOptionIndex"] = q.pop("optionCorrectIndex")
                # Coerce MCQ options to strings
                if "options" in q and isinstance(q["options"], list):
                    q["options"] = [str(opt) for opt in q["options"]]
                
                # Coerce test_cases input/output to strings
                if "test_cases" in q and isinstance(q["test_cases"], list):
                    for tc in q["test_cases"]:
                        if not isinstance(tc, dict):
                            continue
                        for key in ["input", "output"]:
                            val = tc.get(key)
                            if val is None:
                                tc[key] = ""
                            elif not isinstance(val, str):
                                tc[key] = json.dumps(val)
            
            result_json["questions"] = questions
        
        return InterviewQuestionList(**result_json)

    elif isinstance(result_json, list):
        for q in result_json:
            if not isinstance(q, dict):
                continue
            # Ensure id and type
            if "id" not in q or not q.get("id"):
                q["id"] = f"q-{uuid4().hex[:12]}"
            if "type" not in q or not q.get("type"):
                q["type"] = "mcq"
            if "optionCorrectIndex" in q:
                q["correctOptionIndex"] = q.pop("optionCorrectIndex")
            if "options" in q and isinstance(q["options"], list):
                q["options"] = [str(opt) for opt in q["options"]]
            if "test_cases" in q and isinstance(q["test_cases"], list):
                for tc in q["test_cases"]:
                    if not isinstance(tc, dict):
                        continue
                    for key in ["input", "output"]:
                        val = tc.get(key)
                        if val is None:
                            tc[key] = ""
                        elif not isinstance(val, str):
                            tc[key] = json.dumps(val)
        return InterviewQuestionList(questions=result_json)

    else:
        raise QuestionOrchestratorError(
            "Response JSON is neither list nor dict"
        )


# ─────────────────────────────────────────────
# MAIN FUNCTION
# ─────────────────────────────────────────────
def generate_questions_with_adk(prompt: str) -> InterviewQuestionList:
    # Standard Gemini/ADK logic
    try:
        adk_runners = importlib.import_module("google.adk.runners")
        genai_types = importlib.import_module("google.genai.types")
    except ModuleNotFoundError as exc:
        raise QuestionOrchestratorError("google-adk not installed") from exc

    api_key = get_google_api_key()
    if not api_key:
        raise QuestionOrchestratorError("API key not configured")

    import os
    os.environ["GOOGLE_API_KEY"] = api_key

    agent = build_question_generator_agent()
    app_name = "recruitment_automation"

    runner = getattr(adk_runners, "InMemoryRunner")(
        agent=agent, app_name=app_name
    )

    user_id = "recruitment_service"
    session_id = f"question_gen_{uuid4().hex[:12]}"

    runner.session_service.create_session_sync(
        app_name=app_name,
        user_id=user_id,
        session_id=session_id,
    )

    message = genai_types.Content(
        role="user",
        parts=[genai_types.Part.from_text(text=prompt)],
    )

    MAX_RETRIES = 2
    last_error = None
    raw_text = ""

    for attempt in range(MAX_RETRIES):
        text_parts: list[str] = []
        try:
            for event in runner.run(
                user_id=user_id,
                session_id=session_id,
                new_message=message,
            ):
                if event.author == "user" or not event.content or not event.content.parts:
                    continue
                text = "".join(part.text or "" for part in event.content.parts)
                if text:
                    text_parts.append(text)
        except Exception as exc:
            raise QuestionOrchestratorError(f"ADK execution failed: {exc}") from exc

        if not text_parts:
            raise QuestionOrchestratorError("Empty response from ADK")

        raw_text = "\n".join(text_parts)
        logger.info("Attempt %d - Output length: %d", attempt + 1, len(raw_text))

        try:
            result_json = _safe_parse_json(raw_text)
            break  # success
        except QuestionOrchestratorError as exc:
            last_error = exc
            logger.warning("Attempt %d parse failed: %s — retrying...", attempt + 1, exc)
    else:
        raise QuestionOrchestratorError(
            f"Failed after {MAX_RETRIES} retries. Last raw output (500 chars):\n{raw_text[:500]}"
        ) from last_error

    return _normalize_question_list(result_json)