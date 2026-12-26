from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models.recruitment import IntegrationTokenModel
from app.utils.json_http import form_urlencoded_request


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def upsert_oauth_tokens(
    db: AsyncSession,
    *,
    provider: str,
    token_payload: dict[str, Any],
    account_email: str | None,
) -> None:
    """Persist OAuth tokens from an authorization-code exchange."""
    refresh = token_payload.get("refresh_token")
    access = token_payload.get("access_token")
    expires_in = token_payload.get("expires_in")
    if not isinstance(access, str) or not access:
        return

    expires_at: datetime | None = None
    if isinstance(expires_in, (int, float)):
        expires_at = _utcnow() + timedelta(seconds=float(expires_in))

    row = await db.scalar(select(IntegrationTokenModel).where(IntegrationTokenModel.provider == provider))
    if row is None:
        if not isinstance(refresh, str) or not refresh:
            return
        row = IntegrationTokenModel(provider=provider, refresh_token=refresh)
        db.add(row)
    elif isinstance(refresh, str) and refresh:
        row.refresh_token = refresh

    row.access_token = access
    row.access_expires_at = expires_at
    if account_email:
        row.account_email = account_email.strip()

    await db.commit()


async def get_valid_access_token(db: AsyncSession, *, provider: str) -> str:
    """Return a non-expired access token, refreshing with refresh_token when needed."""
    settings = get_settings()
    row = await db.scalar(select(IntegrationTokenModel).where(IntegrationTokenModel.provider == provider))
    if row is None:
        raise RuntimeError(f"No stored OAuth token for {provider}. Connect {provider} in Settings.")

    now = _utcnow()
    buffer = timedelta(minutes=2)

    # Normalize stored expiration to an aware datetime (assume UTC when naive).
    access_expires_at = row.access_expires_at
    if access_expires_at is not None and access_expires_at.tzinfo is None:
        access_expires_at = access_expires_at.replace(tzinfo=timezone.utc)

    if (
        row.access_token
        and access_expires_at
        and access_expires_at > now + buffer
    ):
        return row.access_token

    if provider == "zoom":
        new_tokens = _refresh_zoom_token(settings, row.refresh_token)
    elif provider == "google":
        new_tokens = _refresh_google_token(settings, row.refresh_token)
    else:
        raise RuntimeError(f"Unknown provider: {provider}")

    access = new_tokens.get("access_token")
    if not isinstance(access, str) or not access:
        raise RuntimeError(f"Token refresh for {provider} did not return access_token.")

    expires_in = new_tokens.get("expires_in")
    expires_at: datetime | None = None
    if isinstance(expires_in, (int, float)):
        expires_at = _utcnow() + timedelta(seconds=float(expires_in))

    new_refresh = new_tokens.get("refresh_token")
    if isinstance(new_refresh, str) and new_refresh:
        row.refresh_token = new_refresh

    row.access_token = access
    row.access_expires_at = expires_at
    await db.commit()
    await db.refresh(row)
    return access


def _refresh_zoom_token(settings: Any, refresh_token: str, *, public_client_id: str = "") -> dict[str, Any]:
    if public_client_id:
        return form_urlencoded_request(
            settings.zoom_token_url,
            data={"grant_type": "refresh_token", "refresh_token": refresh_token, "client_id": public_client_id},
        )
    basic = base64.b64encode(
        f"{settings.zoom_client_id}:{settings.zoom_client_secret}".encode("utf-8")
    ).decode("utf-8")
    return form_urlencoded_request(
        settings.zoom_token_url,
        data={
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        },
        basic_auth=basic,
    )


def _refresh_google_token(settings: Any, refresh_token: str) -> dict[str, Any]:
    return form_urlencoded_request(
        settings.google_oauth_token_url,
        data={
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        },
    )
