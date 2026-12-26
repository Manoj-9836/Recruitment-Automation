from datetime import date, datetime, timezone
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import AuthenticatedPrincipal, require_hr
from app.db.models.recruitment import CandidateModel, RecruiterDecisionModel
from app.db.session import get_db_session

router = APIRouter(prefix="/recruiter/decisions", tags=["recruiter"], dependencies=[Depends(require_hr)])


class Scorecard(BaseModel):
    ratings: list[int] = Field(min_length=5, max_length=5)
    note: str = Field(default="", max_length=700)


class OfferTerms(BaseModel):
    salary: int | None = Field(default=None, ge=0, le=10000000000)
    currency: str = Field(pattern="^[A-Z]{3}$")
    startDate: date | None = None
    status: Literal["Draft", "Approved", "Sent"]
    expectedRevision: int | None = Field(None, ge=0)


@router.get("")
async def list_decisions(db: AsyncSession = Depends(get_db_session)):
    rows = await db.scalars(select(RecruiterDecisionModel).join(CandidateModel, CandidateModel.id == RecruiterDecisionModel.candidate_id))
    return [dict(candidateId=r.candidate_id, kind="scorecard" if r.kind.startswith("scorecard-") else r.kind, author=r.author, **r.content) for r in rows]


async def save(db, candidate_id, kind, author, content):
    if not await db.get(CandidateModel, candidate_id):
        raise HTTPException(404, "Candidate not found.")
    content["updated"] = datetime.now(timezone.utc).isoformat()
    await db.merge(RecruiterDecisionModel(candidate_id=candidate_id, kind=kind, author=author, content=content))
    await db.commit()
    return dict(candidateId=candidate_id, kind=kind, author=author, **content)


@router.put("/{candidate_id}/scorecard")
async def submit_scorecard(candidate_id: str, body: Scorecard, principal: AuthenticatedPrincipal = Depends(require_hr), db: AsyncSession = Depends(get_db_session)):
    if any(r < 1 or r > 5 for r in body.ratings):
        raise HTTPException(422, "Rate each competency from 1 to 5.")
    return await save(db, candidate_id, "scorecard", principal.email, body.model_dump())


@router.put("/{candidate_id}/offer")
async def record_offer(candidate_id: str, body: OfferTerms, principal: AuthenticatedPrincipal = Depends(require_hr), db: AsyncSession = Depends(get_db_session)):
    # Lock a stable parent even when the offer has not been created yet.
    locked = await db.execute(update(CandidateModel).where(CandidateModel.id == candidate_id)
                              .values(revision=CandidateModel.revision))
    if not locked.rowcount:
        raise HTTPException(404, "Candidate not found.")
    payload = body.model_dump(mode="json", exclude={"expectedRevision"})
    previous = await db.get(RecruiterDecisionModel, (candidate_id, "offer", ""))
    before = previous.content if previous else {}
    version = before.get("revision", 0)
    if body.expectedRevision is not None and version != body.expectedRevision:
        raise HTTPException(409, "Offer changed. Reload before saving.")
    payload["revision"] = version + 1
    approval = before.get("approvedBy")
    if body.status == "Draft":
        approval = None
    elif body.status == "Approved":
        approval = principal.email
    elif not approval or before.get("status") not in {"Approved", "Sent"} or any(
            payload[key] != before.get(key) for key in ("salary", "currency", "startDate")):
        raise HTTPException(409, "Approve the offer before recording it as sent.")
    payload["approvedBy"] = approval
    return await save(db, candidate_id, "offer", "", payload)
