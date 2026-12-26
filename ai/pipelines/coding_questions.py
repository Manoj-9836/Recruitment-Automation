import asyncio
from functools import partial

from ai.adk.orchestrators.question_orchestrator import generate_questions_with_adk
from ai.models.recruitment import QuestionGenerationPayload, InterviewQuestionList


def build_coding_question_prompt(payload: QuestionGenerationPayload) -> str:
    return f"""Generate exactly 3 coding-related assessment questions for a candidate applying for "{payload.job_title}".

The assessment MUST include exactly 3 questions:
1. One "Problem Solving Coding" question (Focus: Data Structures, Algorithms, or Core Logic).
2. One "Database (Backend)" question (Focus: SQL Querying, Schema Design, or Data Relationships).
3. One "Frontend Coding" question (Focus: JavaScript UI data transformations).

CONTEXT (Job Description):
{payload.jd_text[:1500]}

ROUND NAME: {payload.round_name}

OUTPUT REQUIREMENTS:
- Provide exactly 3 questions.
- Each question must have a unique "id".
- "type" must be one of: "coding", "sql", "frontend".
- "question" should be a 1-sentence summary of the task.
- "problem_title" should be a catchy title (e.g., "Dynamic Inventory Grid").
- "problem_description" must be a detailed Markdown string including: 
    - Problem statement
    - Inputs/Outputs format
    - Example cases
    - Constraints
- "boilerplate" must be valid starter code:
    - For "coding": Python starter using input() and print(), no third-party imports. Set solution_language to python.
    - For "sql": SQLite SELECT query. schema_sql contains CREATE TABLE statements only. Each test input contains INSERT statements for a fresh database. Expected output uses pipe-separated columns and newline-separated rows in a deterministic order. Set solution_language to sql.
    - For "frontend": Test pure JavaScript UI data transformations (no DOM or packages). Read the string stdin, print with console.log. Set solution_language to javascript.
- "test_cases" must be an array of 3 to 5 objects with "input" and "output" strings (if these are objects/JSON, they MUST be returned as a JSON-stringified string, not a raw JSON object).
- For "sql", also provide "schema_sql" to set up the tables.

Provide output strictly as a flat JSON object matching the InterviewQuestionList schema (do not wrap it in a root key like "InterviewQuestionList").
"""


async def generate_coding_questions_ai(payload: QuestionGenerationPayload) -> InterviewQuestionList:
    """Run the synchronous ADK pipeline for coding questions."""
    prompt = build_coding_question_prompt(payload)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, partial(generate_questions_with_adk, prompt))
