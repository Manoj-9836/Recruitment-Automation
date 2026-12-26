from fastapi import APIRouter
from fastapi import Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.recruitment import UserModel
from app.db.session import get_db_session
from app.schemas.auth import LoginRequest, LoginResponse
from app.utils.security import verify_password, hash_account_password, password_work
from app.utils.token_manager import get_token_manager

router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/health")
async def auth_health() -> dict[str, str]:
    return {"module": "auth", "status": "ok"}


@router.post("/login", response_model=LoginResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db_session)) -> LoginResponse:
    username = payload.username.strip().lower()
    password = payload.password

    # Look up user in database
    user = await db.scalar(select(UserModel).where(func.lower(UserModel.email) == username))
    
    await db.commit()
    if not user or not await password_work(verify_password, password, user.password_hash):
        return LoginResponse(
            authenticated=False,
            role="hr",
            message="Invalid credentials.",
        )

    upgraded = None
    if not user.password_hash.startswith("scrypt$"):
        upgraded = await password_work(hash_account_password, password)
    user = await db.scalar(select(UserModel).where(
        UserModel.id == user.id, UserModel.password_hash == user.password_hash,
        func.lower(UserModel.email) == username,
    ).with_for_update().execution_options(populate_existing=True))
    if not user:
        return LoginResponse(authenticated=False, role="hr", message="Invalid credentials.")
    admin = user.role == "admin"
    if not admin and user.role not in {"recruiter", "hr", "tr"}:
        return LoginResponse(
            authenticated=False,
            role="hr",
            message="Invalid credentials.",
        )

    if upgraded:
        user.password_hash = upgraded
        await db.flush()
    # Authentication successful
    return LoginResponse(
        authenticated=True,
        role="hr" if admin else "recruiter",
        message="Signed in.",
        access_token=(get_token_manager().create_hr_access_token if admin else get_token_manager().create_recruiter_access_token)(user.id, user.email),
        token_type="bearer",
        expires_in=get_token_manager().settings.jwt_access_token_expire_hours * 3600,
    )
