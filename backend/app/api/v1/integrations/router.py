import base64
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import get_db_session
from app.services.integration_tokens import upsert_oauth_tokens

router = APIRouter(prefix="/integrations", tags=["integrations"])
settings = get_settings()
logger = logging.getLogger(__name__)


def _require_zoom_credentials() -> None:
    if not settings.zoom_client_id or not settings.zoom_client_secret:
        raise HTTPException(
            status_code=500,
            detail="Zoom OAuth is not configured. Set ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET.",
        )


def _require_google_credentials() -> None:
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(
            status_code=500,
            detail=(
                "Google Calendar OAuth is not configured. "
                "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET."
            ),
        )


def _exchange_zoom_code_for_token(code: str) -> dict[str, object]:
    payload = urlencode(
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": settings.zoom_redirect_url,
        }
    )
    basic_auth = base64.b64encode(
        f"{settings.zoom_client_id}:{settings.zoom_client_secret}".encode("utf-8")
    ).decode("utf-8")
    request = Request(
        url=f"{settings.zoom_token_url}?{payload}",
        method="POST",
        headers={
            "Authorization": f"Basic {basic_auth}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    try:
        with urlopen(request, timeout=20) as response:
            body = response.read().decode("utf-8")
            return json.loads(body)
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise HTTPException(
            status_code=502,
            detail=f"Zoom token exchange failed: {detail or str(exc)}",
        ) from exc
    except URLError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unable to reach Zoom token endpoint: {exc.reason}",
        ) from exc


def _exchange_google_code_for_token(code: str) -> dict[str, object]:
    body = urlencode(
        {
            "code": code,
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "redirect_uri": settings.google_calendar_redirect_url,
            "grant_type": "authorization_code",
        }
    ).encode("utf-8")
    request = Request(
        url=settings.google_oauth_token_url,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        data=body,
    )
    try:
        with urlopen(request, timeout=20) as response:
            payload = response.read().decode("utf-8")
            return json.loads(payload)
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise HTTPException(
            status_code=502,
            detail=f"Google token exchange failed: {detail or str(exc)}",
        ) from exc
    except URLError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unable to reach Google token endpoint: {exc.reason}",
        ) from exc


def _fetch_zoom_user_email(access_token: str) -> str | None:
    request = Request(
        url=settings.zoom_user_info_url,
        method="GET",
        headers={
            "Authorization": f"Bearer {access_token}",
        },
    )
    try:
        with urlopen(request, timeout=20) as response:
            body = response.read().decode("utf-8")
            parsed = json.loads(body)
            email = parsed.get("email")
            if isinstance(email, str) and email.strip():
                return email.strip()
            return None
    except Exception:
        return None


def _fetch_google_user_email(access_token: str) -> str | None:
    request = Request(
        url=settings.google_user_info_url,
        method="GET",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    try:
        with urlopen(request, timeout=20) as response:
            body = response.read().decode("utf-8")
            parsed = json.loads(body)
            email = parsed.get("email")
            if isinstance(email, str) and email.strip():
                return email.strip()
            return None
    except Exception:
        return None


@router.get("/zoom/auth-url")
async def get_zoom_auth_url() -> dict[str, str]:
    _require_zoom_credentials()

    scopes = settings.zoom_oauth_scopes.strip()
    query_params: dict[str, str] = {
        "response_type": "code",
        "client_id": settings.zoom_client_id,
        "redirect_uri": settings.zoom_redirect_url,
    }
    if scopes:
        query_params["scope"] = scopes
    query = urlencode(query_params)
    authorization_url = f"{settings.zoom_authorize_url}?{query}"
    return {
        "authorization_url": authorization_url,
        "redirect_url": settings.zoom_redirect_url,
    }


@router.get("/zoom/redirect")
async def zoom_oauth_redirect(
    code: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db_session),
) -> RedirectResponse:
    if error:
        destination = (
            f"{settings.frontend_base_url.rstrip('/')}/?zoom_status=error"
            f"&zoom_error={quote(error)}"
        )
        return RedirectResponse(url=destination, status_code=302)

    if not code:
        destination = (
            f"{settings.frontend_base_url.rstrip('/')}/?zoom_status=error"
            "&zoom_error=missing_code"
        )
        return RedirectResponse(url=destination, status_code=302)

    _require_zoom_credentials()
    token_payload = _exchange_zoom_code_for_token(code)
    access_token = token_payload.get("access_token")
    if not isinstance(access_token, str) or not access_token:
        destination = (
            f"{settings.frontend_base_url.rstrip('/')}/?zoom_status=error"
            "&zoom_error=missing_access_token"
        )
        return RedirectResponse(url=destination, status_code=302)

    email = _fetch_zoom_user_email(access_token)
    try:
        await upsert_oauth_tokens(
            db,
            provider="zoom",
            token_payload=token_payload,
            account_email=email,
        )
    except Exception:
        pass

    destination = f"{settings.frontend_base_url.rstrip('/')}/?zoom_status=connected"
    if email:
        destination += f"&zoom_email={quote(email)}"

    return RedirectResponse(url=destination, status_code=302)


@router.get("/google-calendar/auth-url")
async def get_google_calendar_auth_url() -> dict[str, str]:
    _require_google_credentials()

    query = urlencode(
        {
            "client_id": settings.google_client_id,
            "redirect_uri": settings.google_calendar_redirect_url,
            "response_type": "code",
            "access_type": "offline",
            "prompt": "consent",
            "scope": "https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/userinfo.email",
        }
    )
    authorization_url = f"{settings.google_oauth_authorize_url}?{query}"
    return {
        "authorization_url": authorization_url,
        "redirect_url": settings.google_calendar_redirect_url,
    }


@router.get("/google-calendar/redirect")
async def google_calendar_oauth_redirect(
    code: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db_session),
) -> RedirectResponse:
    if error:
        destination = (
            f"{settings.frontend_base_url.rstrip('/')}/?google_calendar_status=error"
            f"&google_calendar_error={quote(error)}"
        )
        return RedirectResponse(url=destination, status_code=302)

    if not code:
        destination = (
            f"{settings.frontend_base_url.rstrip('/')}/?google_calendar_status=error"
            "&google_calendar_error=missing_code"
        )
        return RedirectResponse(url=destination, status_code=302)

    _require_google_credentials()
    token_payload = _exchange_google_code_for_token(code)
    access_token = token_payload.get("access_token")
    if not isinstance(access_token, str) or not access_token:
        destination = (
            f"{settings.frontend_base_url.rstrip('/')}/?google_calendar_status=error"
            "&google_calendar_error=missing_access_token"
        )
        return RedirectResponse(url=destination, status_code=302)

    email = _fetch_google_user_email(access_token)
    try:
        await upsert_oauth_tokens(
            db,
            provider="google",
            token_payload=token_payload,
            account_email=email,
        )
    except Exception:
        logger.exception("Failed to persist Google OAuth tokens")

    destination = (
        f"{settings.frontend_base_url.rstrip('/')}/?google_calendar_status=connected"
    )
    if email:
        destination += f"&google_calendar_email={quote(email)}"

    return RedirectResponse(url=destination, status_code=302)
