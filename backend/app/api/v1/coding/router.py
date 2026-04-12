from fastapi import APIRouter
from pydantic import BaseModel
from .executor import evaluate_submission

class EvaluationRequest(BaseModel):
    type: str
    code: str
    test_cases: list[dict[str, str]]
    schema_sql: str | None = None

router = APIRouter(prefix="/coding", tags=["coding"])


@router.get("/health")
async def coding_health() -> dict[str, str]:
    return {"module": "coding", "status": "ok"}


@router.post("/evaluate")
async def evaluate_code_api(body: EvaluationRequest):
    result = await evaluate_submission(
        type=body.type,
        code=body.code,
        test_cases=body.test_cases,
        schema_sql=body.schema_sql
    )
    return result
