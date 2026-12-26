from fastapi import APIRouter, Depends, HTTPException, status
import time
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.recruitment import CandidateModel, CandidateSetupModel
from app.schemas.auth import AccountSetup, LoginRequest
from app.services.recruiter_notifications import digest
from app.db.session import get_db_session
from app.utils.security import password_work, verify_password, hash_account_password
from app.utils.token_manager import get_token_manager
from app.api.dependencies import get_current_principal

router = APIRouter(prefix="/auth", tags=["candidate-auth"])


@router.post("/candidate/setup")
async def complete_setup(body: AccountSetup, db: AsyncSession = Depends(get_db_session)):
    key = digest(body.token)
    invite = await db.scalar(select(CandidateSetupModel).where(CandidateSetupModel.digest == key))
    if invite is None:
        raise HTTPException(410, "This setup link is no longer available.")
    email = invite.email
    await db.commit()
    encoded = await password_work(hash_account_password, body.password)
    consumed = await db.execute(delete(CandidateSetupModel).where(
        CandidateSetupModel.digest == key, CandidateSetupModel.expires > int(time.time())))
    if not consumed.rowcount:
        raise HTTPException(410, "This setup link has expired.")
    changed = await db.execute(update(CandidateModel).where(func.lower(CandidateModel.email) == email,
        CandidateModel.password_hash.is_(None), CandidateModel.authorization_status.in_(["authorized","credentials_sent"])
    ).values(password_hash=encoded))
    if not changed.rowcount:
        raise HTTPException(410, "This setup link is no longer available.")
    await db.commit()
    return {"email": email}


@router.post("/candidate/login")
async def candidate_login(
    payload: LoginRequest,
    db: AsyncSession = Depends(get_db_session),
):
    """Authenticate a candidate and return JWT tokens."""
    username, password = payload.username, payload.password
    if not username or not password:
        raise HTTPException(401, "Invalid credentials")
    candidates = (
        await db.scalars(
            select(CandidateModel).where(func.lower(CandidateModel.email) == username.strip().lower()).order_by(CandidateModel.applied_at.desc(), CandidateModel.id)
        )
    ).all()

    if not candidates:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    await db.commit()
    candidate = None
    verified = {}
    for item in candidates:
        if not item.password_hash or item.authorization_status not in {"authorized", "credentials_sent", "portal_accessed"}:
            continue
        if item.password_hash not in verified:
            verified[item.password_hash] = await password_work(verify_password, password, item.password_hash)
        if verified[item.password_hash]:
            candidate = item
            break
    if not candidate:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    encoded = candidate.password_hash
    if not encoded.startswith("scrypt$"):
        encoded = await password_work(hash_account_password, password)
    changed = await db.execute(update(CandidateModel).where(
        CandidateModel.id == candidate.id, CandidateModel.email == candidate.email,
        CandidateModel.password_hash == candidate.password_hash,
        CandidateModel.authorization_status.in_(["authorized", "credentials_sent", "portal_accessed"]),
    ).values(password_hash=encoded, authorization_status="portal_accessed"))
    if not changed.rowcount:
        raise HTTPException(401, "Invalid credentials")
    await db.commit()

    # Generate tokens
    token_manager = get_token_manager()
    tokens = token_manager.create_tokens(candidate.id, candidate.email)

    return tokens.model_dump(exclude={"refresh_token"})


@router.post("/candidate/validate")
async def validate_candidate_token(principal=Depends(get_current_principal)):
    if principal.role != "candidate":
        raise HTTPException(403, "Candidate session required")
    return {"valid": True, "candidateId": principal.subject_id, "email": principal.email}
