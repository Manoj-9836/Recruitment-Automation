"""Private TLS ingress only. Run on isolated compute without production DB or OAuth secrets."""
from secrets import compare_digest
from fastapi import FastAPI, Header, HTTPException

from app.api.v1.coding.executor import evaluate_local
from app.api.v1.coding.router import EvaluationRequest
from app.core.config import get_settings

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.post("/evaluate")
async def run(body: EvaluationRequest, authorization: str = Header("")):
    secret = get_settings().sandbox_secret
    if len(secret) < 32 or not compare_digest(authorization.encode(), ("Bearer " + secret).encode()):
        raise HTTPException(403)
    return await evaluate_local(**body.model_dump())
