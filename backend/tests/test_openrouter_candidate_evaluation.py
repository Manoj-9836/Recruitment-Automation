import io
import json
import os
from unittest.mock import patch
from urllib.error import HTTPError

import pytest

from ai.models.recruitment import CandidateApplicationPayload, CandidateEvaluationResult
from ai.pipelines import application_evaluation
from ai.providers.candidate_evaluation import OpenRouterError, evaluate_with_openrouter, request_openrouter_json


MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free"
PROMPT = "Evaluate this candidate."


def _completion(content: str) -> io.BytesIO:
    response = {
        "choices": [
            {
                "message": {
                    "content": content,
                }
            }
        ]
    }
    return io.BytesIO(json.dumps(response).encode("utf-8"))


@patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key", "OPENROUTER_MODEL": MODEL,
                         "OPENROUTER_FALLBACK_MODELS": "openrouter/free", "OPENROUTER_TIMEOUT_SECONDS": "90"})
@patch("ai.providers.candidate_evaluation.time.monotonic", side_effect=[10, 10, 23])
@patch("ai.providers.candidate_evaluation.urlopen")
def test_interrupted_completion_uses_fallback_with_remaining_time(mock_urlopen, _clock):
    mock_urlopen.side_effect = [io.BytesIO(b""), _completion('{"questions":[]}')]
    assert request_openrouter_json(PROMPT, time_budget=30) == {"questions": []}
    first, second = mock_urlopen.call_args_list
    assert first.kwargs["timeout"] == 30
    assert second.kwargs["timeout"] == 17
    assert json.loads(second.args[0].data)["model"] == "openrouter/free"


@patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key", "OPENROUTER_MODEL": MODEL})
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_uses_configured_model_and_parses_result(mock_urlopen):
    mock_urlopen.return_value = _completion(
        json.dumps(
            {
                "ats_score": 87,
                "suitability": 91,
                "extracted_skills": ["Python", "FastAPI"],
                "professional_summary": "Backend engineer",
            }
        )
    )

    result = evaluate_with_openrouter(PROMPT)

    request = mock_urlopen.call_args.args[0]
    request_payload = json.loads(request.data)
    assert request.full_url == "https://openrouter.ai/api/v1/chat/completions"
    assert request.get_header("Authorization") == "Bearer test-key"
    assert request_payload["model"] == MODEL
    assert request_payload["messages"] == [{"role": "user", "content": PROMPT}]
    assert result.ats_score == 87
    assert result.suitability == 91
    assert result.extracted_skills == ["Python", "FastAPI"]


@patch.dict(os.environ, {"OPENROUTER_API_KEY": ""})
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_requires_api_key(mock_urlopen):
    with pytest.raises(OpenRouterError, match="OPENROUTER_API_KEY"):
        evaluate_with_openrouter(PROMPT)

    mock_urlopen.assert_not_called()


@patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"})
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_reports_http_errors(mock_urlopen):
    mock_urlopen.side_effect = HTTPError(
        "https://openrouter.ai/api/v1/chat/completions",
        429,
        "Too Many Requests",
        hdrs=None,
        fp=None,
    )

    with pytest.raises(OpenRouterError, match="HTTP 429"):
        evaluate_with_openrouter(PROMPT)


@patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"})
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_rejects_malformed_model_json(mock_urlopen):
    mock_urlopen.return_value = _completion("Not JSON")

    with pytest.raises(OpenRouterError, match="did not contain JSON"):
        evaluate_with_openrouter(PROMPT)


@patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"})
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_rejects_missing_ats_score(mock_urlopen):
    mock_urlopen.return_value = _completion(json.dumps({"suitability": 80}))

    with pytest.raises(OpenRouterError, match="candidate evaluation schema"):
        evaluate_with_openrouter(PROMPT)


def test_candidate_application_pipeline_uses_openrouter(monkeypatch):
    payload = CandidateApplicationPayload(
        job_title="Backend Engineer",
        required_ats=75,
        jd_text="Python APIs",
        candidate_name="Test Candidate",
        email="candidate@example.com",
        resume_text="Python backend engineer",
    )
    expected = CandidateEvaluationResult(ats_score=80, suitability=85)
    prompts = []

    def fake_evaluation(prompt: str) -> CandidateEvaluationResult:
        prompts.append(prompt)
        return expected

    monkeypatch.setattr(application_evaluation, "evaluate_with_openrouter", fake_evaluation)

    result = application_evaluation.evaluate_candidate_application(payload)

    assert result is expected
    assert prompts and "Backend Engineer" in prompts[0]


def test_candidate_application_pipeline_logs_fallback_on_provider_error(caplog, monkeypatch):
    # Importing the API configures the root logger to suppress warnings.
    caplog.set_level("WARNING", logger=application_evaluation.__name__)
    payload = CandidateApplicationPayload(
        job_title="Backend Engineer",
        required_ats=75,
        jd_text="Python APIs",
        candidate_name="Test Candidate",
        email="candidate@example.com",
        resume_text="Python backend engineer",
    )

    def fail_evaluation(_prompt: str) -> CandidateEvaluationResult:
        assert _prompt
        raise OpenRouterError("OpenRouter returned HTTP 503")

    monkeypatch.setattr(application_evaluation, "evaluate_with_openrouter", fail_evaluation)

    result = application_evaluation.evaluate_candidate_application(payload)

    assert result.ats_score >= 20
    assert "using local fallback" in caplog.text


@patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key", "OPENROUTER_MODEL": MODEL, "OPENROUTER_FALLBACK_MODELS": ""})
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_extracts_fenced_json_with_surrounding_braces(mock_urlopen):
    mock_urlopen.return_value = _completion(
        'Here is the evaluation:\n```json\n{"ats_score": 84, "suitability": 89}\n```\nNote: {placeholder}'
    )

    result = evaluate_with_openrouter(PROMPT)

    assert result.ats_score == 84
    assert result.suitability == 89


@patch.dict(
    os.environ,
    {
        "OPENROUTER_API_KEY": "test-key",
        "OPENROUTER_MODEL": MODEL,
        "OPENROUTER_FALLBACK_MODELS": "openrouter/free",
    },
)
@patch("ai.providers.candidate_evaluation.time.sleep")
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_falls_back_after_transient_errors(mock_urlopen, _mock_sleep):
    mock_urlopen.side_effect = [
        HTTPError("https://openrouter.ai/api/v1/chat/completions", 429, "Rate limit", hdrs=None, fp=None),
        HTTPError("https://openrouter.ai/api/v1/chat/completions", 429, "Rate limit", hdrs=None, fp=None),
        _completion(json.dumps({"ats_score": 90, "suitability": 92})),
    ]

    result = evaluate_with_openrouter(PROMPT)

    assert result.ats_score == 90
    models_called = [json.loads(c.args[0].data)["model"] for c in mock_urlopen.call_args_list]
    assert models_called == [MODEL, MODEL, "openrouter/free"]


@patch.dict(
    os.environ,
    {"OPENROUTER_API_KEY": "test-key", "OPENROUTER_MODEL": MODEL, "OPENROUTER_FALLBACK_MODELS": ""},
)
@patch("ai.providers.candidate_evaluation.urlopen")
def test_evaluate_with_openrouter_retries_without_response_format_on_400(mock_urlopen):
    mock_urlopen.side_effect = [
        HTTPError("https://openrouter.ai/api/v1/chat/completions", 400, "Bad Request", hdrs=None, fp=None),
        _completion(json.dumps({"ats_score": 78, "suitability": 80})),
    ]

    result = evaluate_with_openrouter(PROMPT)

    assert result.ats_score == 78
    first_payload = json.loads(mock_urlopen.call_args_list[0].args[0].data)
    second_payload = json.loads(mock_urlopen.call_args_list[1].args[0].data)
    assert "response_format" in first_payload
    assert "response_format" not in second_payload
