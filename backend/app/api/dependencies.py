from __future__ import annotations

from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings
from app.db.session import get_db_session
from app.db.models.recruitment import CandidateModel, UserModel

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedPrincipal:
    role: str
    email: str
    subject_id: str


def decode_access_token(token: str) -> AuthenticatedPrincipal | None:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm], issuer=settings.jwt_issuer,
            audience=settings.jwt_audience, options={"require":["iat","exp","type","role"]},
        )
    except jwt.InvalidTokenError:
        return None

    if payload.get("type") != "access":
        return None

    email = payload.get("email")
    role = payload.get("role")
    if role == "hr":  # Legacy staff sessions predate assignment-scoped permissions.
        return None
    if role == "admin":
        role = "hr"
    subject_id = payload.get("user_id")

    if role == "candidate":
        subject_id = payload.get("candidate_id")
    elif role is None and payload.get("candidate_id"):
        role = "candidate"
        subject_id = payload.get("candidate_id")

    if role not in {"hr", "candidate"} or not email or not subject_id:
        return None

    return AuthenticatedPrincipal(role=role, email=email, subject_id=subject_id)


async def current_identity(db, principal):
    if not principal:
        return False
    if principal.role == "hr":
        if not str(principal.subject_id).isdigit():
            return False
        row = await db.get(UserModel, int(principal.subject_id))
        return bool(row and row.email == principal.email and row.role == "admin")
    row = await db.get(CandidateModel, principal.subject_id)
    return bool(row and row.email == principal.email and row.authorization_status in
                {"authorized", "credentials_sent", "portal_accessed"})


async def get_current_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db=Depends(get_db_session),
) -> AuthenticatedPrincipal:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    principal = decode_access_token(credentials.credentials)
    if not await current_identity(db, principal):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return principal


async def get_optional_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db=Depends(get_db_session),
) -> AuthenticatedPrincipal | None:
    if credentials is None:
        return None
    principal = decode_access_token(credentials.credentials)
    if not await current_identity(db, principal):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return principal


async def require_hr(
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
) -> AuthenticatedPrincipal:
    if principal.role != "hr":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="HR access required",
        )
    return principal


async def require_authenticated(
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
) -> AuthenticatedPrincipal:
    return principal
