"""Per-account credentials for the interviewer and admin workspaces."""
import asyncio
import base64
import hashlib
import hmac
import time

from cryptography.fernet import Fernet, MultiFernet
from sqlalchemy.ext.asyncio import async_sessionmaker
from fastapi import HTTPException
from sqlalchemy import select

from app.core.config import get_settings
from app.db.models.recruitment import ConnectedAccount
from app.services.integration_tokens import _refresh_google_token, _refresh_zoom_token


def owner_key(role, email):
    return f"{role}:{email.strip().lower()}"


def _cipher(owner, provider):
    settings = get_settings()
    secret = settings.zoom_client_secret if provider == "zoom" else settings.google_client_secret
    key = hmac.digest(secret.encode(), f"hireflow:{owner}:{provider}:{settings.jwt_secret_key}".encode(), hashlib.sha256)
    legacy = Fernet(base64.urlsafe_b64encode(key))
    keys = [Fernet(base64.urlsafe_b64encode(hmac.digest(master.encode(),
            f"hireflow:v2:{owner}:{provider}".encode(), hashlib.sha256)))
            for master in (settings.grant_key, settings.previous_grant_key) if master]
    return MultiFernet([*keys, legacy])


async def save_grant(db, owner, provider, email, payload):
    if not email or not payload.get("access_token"):
        raise ValueError("Provider identity unavailable")
    email = email.strip().lower()
    if owner.startswith("recruiter:") and owner != owner_key("recruiter", email):
        raise ValueError("Use the account matching your recruiter email.")
    row = await db.get(ConnectedAccount, (owner, provider))
    if not payload.get("refresh_token") and (not row or row.account_email != email):
        raise ValueError("Offline access required")
    if not row:
        row = ConnectedAccount(owner=owner, provider=provider)
        db.add(row)
    cipher = _cipher(owner, provider)
    if payload.get("refresh_token"):
        row.refresh_token = cipher.encrypt(payload["refresh_token"].encode()).decode()
    row.access_token = cipher.encrypt(payload["access_token"].encode()).decode()
    row.account_email = email
    row.expires = int(time.time()) + int(payload.get("expires_in", 3600))
    await db.commit()


from weakref import WeakValueDictionary
_refresh_locks = WeakValueDictionary()


async def account_token(db, owner, provider):
    # Never commit a caller's business transaction while refreshing a grant.
    lock = _refresh_locks.setdefault((owner, provider), asyncio.Lock())
    async with lock:
        async with async_sessionmaker(db.bind, expire_on_commit=False)() as isolated:
            return await _account_token(isolated, owner, provider)


async def _account_token(db, owner, provider):
    row = await db.scalar(select(ConnectedAccount).where(
        ConnectedAccount.owner == owner, ConnectedAccount.provider == provider).with_for_update())
    label = "Zoom" if provider == "zoom" else "Google Calendar"
    if not row:
        raise HTTPException(409, f"{owner.split(':', 1)[1]} must connect {label} in Settings before booking.")
    try:
        cipher = _cipher(owner, provider)
        if row.expires > time.time() + 120:
            return cipher.decrypt(row.access_token.encode()).decode()
        settings = get_settings()
        token = cipher.decrypt(row.refresh_token.encode()).decode()
        if provider == "zoom":
            if settings.zoom_setup_error:
                raise ValueError(settings.zoom_setup_error)
            public_id = settings.zoom_public_client_id.strip() if settings.zoom_uses_pkce else ""
            payload = await asyncio.to_thread(_refresh_zoom_token, settings, token, public_client_id=public_id)
        else:
            payload = await asyncio.to_thread(_refresh_google_token, settings, token)
        await save_grant(db, owner, provider, row.account_email, payload)
        return payload["access_token"]
    except Exception as exc:
        raise HTTPException(409, f"Reconnect {label} for {owner.split(':', 1)[1]} in Settings.") from exc
