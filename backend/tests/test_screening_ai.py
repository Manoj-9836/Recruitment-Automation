import pytest

from ai.pipelines import screening_assessments
from ai.providers.candidate_evaluation import OpenRouterError


def test_aptitude_questions_are_validated_and_answer_positions_are_shuffled(monkeypatch):
    expected_answers = []
    raw_questions = []
    for index in range(25):
        answer = f"Correct {index}"
        expected_answers.append(answer)
        raw_questions.append(
            {
                "prompt": f"Reasoning question number {index}?",
                "options": [answer, f"Wrong A {index}", f"Wrong B {index}", f"Wrong C {index}"],
                "correct_index": 0,
                "explanation": "The stated information supports this answer.",
            }
        )
    monkeypatch.setattr(
        screening_assessments,
        "request_openrouter_json",
        lambda prompt, **kwargs: {"questions": raw_questions},
    )

    questions = screening_assessments._validated_question_set(
        "Backend Engineer", "Python and API role", "aptitude"
    )

    assert len(questions) == 25
    assert [question["id"] for question in questions] == [
        f"aptitude-{index:02}" for index in range(1, 26)
    ]
    assert all(
        question["options"][question["correct_index"]] == expected_answers[index]
        for index, question in enumerate(questions)
    )


def test_question_generation_rejects_an_incomplete_model_response(monkeypatch):
    monkeypatch.setattr(
        screening_assessments,
        "request_openrouter_json",
        lambda prompt, **kwargs: {"questions": []},
    )

    with pytest.raises(OpenRouterError, match="exactly 25 aptitude questions"):
        screening_assessments._validated_question_set("Engineer", "Python", "aptitude")


def test_coding_generation_uses_original_problem_prompts(monkeypatch):
    prompts = []
    raw_questions = [
        {
            "title": f"Original task {index}",
            "prompt": f"Implement an original solution to the task number {index}.",
            "test_cases": [{"input": "1", "output": "1"}, {"input": "2", "output": "2"}],
                "starter_code": "def solve():\n    pass",
            "rubric": "Assess correctness, edge cases, and time complexity.",
        }
        for index in range(1, 4)
    ]

    def fake_openrouter(prompt, **kwargs):
        prompts.append(prompt)
        return {"questions": raw_questions}

    monkeypatch.setattr(screening_assessments, "request_openrouter_json", fake_openrouter)

    questions = screening_assessments._validated_question_set(
        "Backend Engineer", "Python APIs", "coding"
    )

    assert len(questions) == 3
    assert all(question["rubric"] for question in questions)
    assert "Do not copy or closely paraphrase questions from LeetCode" in prompts[0]

    # Reject a previously selected title even if the provider returns it again.
    raw_questions.append({**raw_questions[0], "title": "New problem", "prompt": "Produce a running total for each prefix of the input."})
    regenerated = screening_assessments._validated_question_set(
        "Backend Engineer", "Python APIs", "coding", exclude=questions[:1]
    )
    assert questions[0]["title"] in prompts[-1]
    assert [q["title"] for q in regenerated] == ["Original task 2", "Original task 3", "New problem"]


def test_coding_grades_require_each_question_exactly_once(monkeypatch):
    questions = [
        {"id": "coding-01", "title": "Task", "prompt": "Prompt", "rubric": "Rubric"}
    ]
    monkeypatch.setattr(
        screening_assessments,
        "request_openrouter_json",
        lambda prompt, **kwargs: {
            "grades": [{"question_id": "unexpected", "score": 90, "feedback": "Good answer."}]
        },
    )

    with pytest.raises(OpenRouterError, match="every coding question exactly once"):
        screening_assessments._grade_coding_answers(
            questions,
            [{"questionId": "coding-01", "code": "print(1)", "language": "python"}],
        )


def test_batched_mcq_generation_recovers_from_partial_invalid_and_duplicate_items(monkeypatch):
    def make_mcq(index: int, *, extra: bool = False, omit_explanation: bool = False) -> dict:
        item = {
            "prompt": f"Solve logical puzzle number {index} with unique reasoning.",
            "options": [f"Ans {index}", f"Opt B {index}", f"Opt C {index}", f"Opt D {index}"],
            "correct_index": 0,
        }
        if not omit_explanation:
            item["explanation"] = "Because the premises imply it."
        if extra:
            item["difficulty"] = "medium"
        return item

    batches = [
        # Batch 1: 10 valid + 1 invalid (duplicate options) + 1 too-short prompt
        [make_mcq(i, extra=(i % 2 == 0), omit_explanation=(i == 1)) for i in range(1, 11)]
        + [
            {
                "prompt": "Duplicate option question should be skipped.",
                "options": ["Same", "same", "C", "D"],
                "correct_index": 0,
                "explanation": "Invalid",
            },
            {
                "prompt": "Short?",
                "options": ["A", "B", "C", "D"],
                "correct_index": 0,
            },
        ],
        # Batch 2: 1 duplicate prompt + 10 new valid
        [make_mcq(1)] + [make_mcq(i) for i in range(11, 21)],
        # Batch 3: remaining 5 valid
        [make_mcq(i) for i in range(21, 26)],
    ]
    calls = []

    def fake_openrouter(prompt, **kwargs):
        calls.append(prompt)
        return {"questions": batches[len(calls) - 1]}

    monkeypatch.setattr(screening_assessments, "request_openrouter_json", fake_openrouter)

    questions = screening_assessments._validated_question_set(
        "Data Analyst", "SQL and analytics", "verbal"
    )

    assert len(calls) == 3
    assert len(questions) == 25
    assert [q["id"] for q in questions] == [f"verbal-{i:02}" for i in range(1, 26)]
    assert questions[0]["explanation"] == "The correct option is supported by the problem statement."


def test_coding_generation_tops_up_missing_valid_items(monkeypatch):
    batches = [
        [
            {
                "title": "Valid Problem One",
                "prompt": "Write a function to compute rolling averages cleanly.",
                "test_cases": [{"input": "1", "output": "1"}, {"input": "2", "output": "2"}],
                "starter_code": "def solve():\n    pass",
                "rubric": "Checks edge cases and O(n) complexity.",
                "language": "python",
            },
            {
                "title": "X",  # too short (< 3 chars), should be skipped
                "prompt": "Too short title.",
                "rubric": "Short",
            },
        ],
        [
            {
                "title": "Valid Problem Two",
                "prompt": "Implement a rate limiter sliding window counter.",
                "test_cases": [{"input": "1", "output": "1"}, {"input": "2", "output": "2"}],
                "starter_code": "",
                "rubric": "Handles timestamps and boundary conditions.",
            },
            {
                "title": "Valid Problem Three",
                "prompt": "Merge overlapping shift intervals efficiently.",
                "test_cases": [{"input": "1", "output": "1"}, {"input": "2", "output": "2"}],
                "starter_code": "",
                "rubric": "Sorts intervals and merges in O(n log n).",
            },
        ],
    ]
    call_count = 0

    def fake_openrouter(prompt, **kwargs):
        nonlocal call_count
        idx = call_count
        call_count += 1
        return {"questions": batches[idx]}

    monkeypatch.setattr(screening_assessments, "request_openrouter_json", fake_openrouter)

    questions = screening_assessments._validated_question_set(
        "Backend Engineer", "Python", "coding"
    )

    assert call_count == 2
    assert len(questions) == 3
    assert [q["id"] for q in questions] == ["coding-01", "coding-02", "coding-03"]
