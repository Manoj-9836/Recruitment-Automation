import asyncio
from functools import partial

from ai.adk.orchestrators.question_orchestrator import generate_questions_with_adk
from ai.models.recruitment import QuestionGenerationPayload, InterviewQuestionList


def build_question_prompt(payload: QuestionGenerationPayload) -> str:
    return f"""Generate 10 multiple-choice questions for a candidate applying for the role of "{payload.job_title}".

BACKGROUND (Job Description Context):
{payload.jd_text[:1500]}

CRITICAL INSTRUCTION:
The current interview round is specifically and strictly focused on: "{payload.round_name}".
EVERY SINGLE QUESTION MUST be specifically testing the candidate's proficiency in "{payload.round_name}". 
DO NOT generate generic questions about the job description unless they directly test "{payload.round_name}".
For example, if the round is "Aptitude", generate logic and math puzzles. If it is "Technical", generate specific technical questions. 

Provide the output strictly as a JSON object matching this schema:
    }}
  ]
}}
Ensure correctOptionIndex is a zero-based integer (0, 1, 2, or 3).
IMPORTANT: Randomize the placement of the correct answer. DO NOT always put the correct answer in the same position (like always Option A or Option B). Vary the correctOptionIndex across the 10 questions.
"""



async def generate_interview_questions_ai(payload: QuestionGenerationPayload) -> InterviewQuestionList:
    """Run the synchronous ADK pipeline in a thread pool to avoid blocking the event loop."""
    prompt = build_question_prompt(payload)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, partial(generate_questions_with_adk, prompt))
