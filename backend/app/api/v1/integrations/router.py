import base64
import json
import asyncio
import hashlib
import secrets
import time
from typing import Literal
from urllib.error import HTTPError, URLError
from app.utils.json_http import _bounded_json
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, Form, HTTPException, Request as BrowserRequest, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import decode_access_token
from app.api.v1.recruiter_access import bearer
from app.core.config import get_settings
from app.db.session import get_db_session
from app.db.models.recruitment import ConnectedAccount, ConnectionRequest
from app.services.connected_accounts import owner_key, save_grant
from app.utils.json_http import form_urlencoded_request

router = APIRouter(prefix="/integrations", tags=["integrations"])
settings = get_settings()



def _require_zoom_credentials() -> None:
    if settings.zoom_setup_error:
        raise HTTPException(503, settings.zoom_setup_error)


def _require_google_credentials() -> None:
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(
            status_code=500,
            detail=(
                "Google Calendar OAuth is not configured. "
                "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET."
            ),
        )


def _exchange_zoom_code_for_token(code: str, verifier: str = "") -> dict[str, object]:
    if settings.zoom_uses_pkce:
        _require_zoom_credentials()
        if not verifier:
            raise ValueError("Missing Zoom code verifier")
        return form_urlencoded_request(settings.zoom_token_url, data={
            "grant_type": "authorization_code", "code": code,
            "client_id": settings.zoom_public_client_id.strip(), "code_verifier": verifier,
            "redirect_uri": settings.zoom_redirect_url,
        })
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
            body = _bounded_json(response)
            return json.loads(body)
    except HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Zoom token exchange failed (HTTP {exc.code})",
        ) from exc
    except URLError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unable to reach Zoom token endpoint.",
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
            payload = _bounded_json(response)
            return json.loads(payload)
    except HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Google token exchange failed (HTTP {exc.code})",
        ) from exc
    except URLError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unable to reach Google token endpoint.",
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
            body = _bounded_json(response)
            parsed = json.loads(body)
            email = parsed.get("email")
            if isinstance(email, str) and email.strip() and parsed.get("verified_email", True):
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
            body = _bounded_json(response)
            parsed = json.loads(body)
            email = parsed.get("email")
            if isinstance(email, str) and email.strip() and parsed.get("verified_email", True):
                return email.strip()
            return None
    except Exception:
        return None


Service = Literal["zoom", "google-calendar"]
GOOGLE_SCOPES = ("https://www.googleapis.com/auth/calendar.freebusy "
                 "https://www.googleapis.com/auth/calendar.events.owned "
                 "https://www.googleapis.com/auth/userinfo.email")


async def viewer(credentials=Depends(bearer), db=Depends(get_db_session)):
    if not credentials:
        raise HTTPException(401, "Sign in to manage interview connections.")
    principal = decode_access_token(credentials.credentials)
    if not principal or principal.role != "hr":
        raise HTTPException(403, "Only admins manage interview connections.")
    from app.api.dependencies import current_identity
    if not await current_identity(db, principal):
        raise HTTPException(401, "Administrator session expired.")
    return owner_key("hr", principal.email)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@router.get("/status")
async def status(owner=Depends(viewer), db: AsyncSession = Depends(get_db_session)):
    role, email = owner.split(":", 1)
    result = {"role": role, "email": email}
    for service, configured in (
        ("zoom", not settings.zoom_setup_error),
        ("google-calendar", settings.google_client_id and settings.google_client_secret),
    ):
        grant = await db.get(ConnectedAccount, (owner, service))
        result[service] = {"configured": bool(configured), "connected": bool(grant),
                           "accountEmail": grant.account_email if grant else None}
    if role == "hr":
        result["zoom"]["setupError"] = settings.zoom_setup_error
        result["zoom"]["redirectUri"] = settings.zoom_redirect_url
    return result


@router.delete("/{service}")
async def disconnect(service: Service, owner=Depends(viewer), db=Depends(get_db_session)):
    for model in (ConnectionRequest, ConnectedAccount):
        await db.execute(delete(model).where(model.owner == owner, model.provider == service))
    await db.commit()
    return {"connected": False}


def _zoom_url(owner: str, state: str, verifier: str = "") -> str:
    scopes = set(settings.zoom_oauth_scopes.split()) | {
        "meeting:write:meeting", "meeting:delete:meeting", "user:read:user"}
    params = dict(response_type="code", state=state, client_id=settings.zoom_client_id,
                  redirect_uri=settings.zoom_redirect_url, scope=" ".join(sorted(scopes)))
    if verifier:
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        params.update(client_id=settings.zoom_public_client_id.strip(),
                      code_challenge_method="S256", code_challenge=challenge)
    return settings.zoom_authorize_url + "?" + urlencode(params)


def _cookie_name(service: Service, state: str) -> str:
    # A second popup must not overwrite another pending request's proof.
    return f"hf_{service}_{digest(state)[:24]}"


def _set_proof(response: Response, service: Service, state: str, proof: str, redirect_uri: str):
    base = urlsplit(settings.backend_base_url)
    local_zoom = (service == "zoom" and settings.app_env.lower() in {"dev", "development"}
                  and base.scheme == "http" and base.hostname == "localhost")
    response.set_cookie(_cookie_name(service, state), proof, max_age=600, httponly=True, samesite="lax",
                        path=urlsplit(redirect_uri).path,
                        secure=redirect_uri.startswith("https://") and not local_zoom)


@router.get("/{service}/auth-url")
async def authorize(service: Service, response: Response, owner=Depends(viewer), db=Depends(get_db_session)):
    if service == "zoom":
        _require_zoom_credentials()
    else:
        _require_google_credentials()
    now = int(time.time())
    response.headers["Cache-Control"] = "no-store"
    await db.execute(delete(ConnectionRequest).where(ConnectionRequest.expires <= now))
    if service == "zoom" and settings.zoom_uses_pkce:
        # The portal can be on localhost while Zoom requires 127.0.0.1. Hand
        # the popup a single-use ticket instead of setting a cookie on the portal.
        ticket = secrets.token_urlsafe(32)
        db.add(ConnectionRequest(owner=owner, provider=service, state_hash=digest(ticket),
                                 browser_hash="pending", expires=now + 90))
        await db.commit()
        target = urlsplit(settings.zoom_redirect_url)
        launch_url = f"{target.scheme}://{target.netloc}/{settings.api_v1_prefix.strip('/')}/integrations/zoom/launch"
        return {"launch_url": launch_url, "ticket": ticket}

    state, browser = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    if service == "zoom":
        redirect_uri = settings.zoom_redirect_url
        url = _zoom_url(owner, state)
    else:
        redirect_uri = settings.google_calendar_redirect_url
        params = dict(response_type="code", state=state, client_id=settings.google_client_id,
                      redirect_uri=redirect_uri, access_type="offline", prompt="consent",
                      scope=GOOGLE_SCOPES)
        url = settings.google_oauth_authorize_url + "?" + urlencode(params)
    db.add(ConnectionRequest(owner=owner, provider=service, state_hash=digest(state),
                             browser_hash=digest(browser), expires=now + 600))
    await db.commit()
    _set_proof(response, service, state, browser, redirect_uri)
    return {"authorization_url": url}


@router.post("/zoom/launch")
async def launch_zoom(request: BrowserRequest, ticket: str = Form(...), db=Depends(get_db_session)):
    """Start PKCE on the exact loopback host that receives the Zoom callback."""
    _require_zoom_credentials()
    target = urlsplit(settings.zoom_redirect_url)
    if not settings.zoom_uses_pkce or request.url.netloc != target.netloc:
        raise HTTPException(400, "Open Zoom from Interview settings on this computer.")
    trusted = set(settings.cors_origins_list)
    for url in (settings.frontend_base_url, settings.candidate_portal_url):
        frontend = urlsplit(url)
        trusted.add(f"{frontend.scheme}://{frontend.netloc}")
        if frontend.hostname == "localhost":
            trusted.add(f"{frontend.scheme}://{frontend.netloc.replace('localhost','127.0.0.1')}")
    if request.headers.get("origin") not in trusted:
        raise HTTPException(403, "Open HireFlow at its configured local address and try again.")
    now = int(time.time())
    owner = await db.scalar(delete(ConnectionRequest).where(
        ConnectionRequest.provider == "zoom", ConnectionRequest.browser_hash == "pending",
        ConnectionRequest.state_hash == digest(ticket), ConnectionRequest.expires > now
    ).returning(ConnectionRequest.owner))
    if not owner or not owner.startswith("hr:"):
        return HTMLResponse("This Zoom sign-in has expired. Close the popup and start again in Settings.", 400)
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    db.add(ConnectionRequest(owner=owner, provider="zoom", state_hash=digest(state),
                             browser_hash=digest(verifier), expires=now + 600))
    await db.commit()
    response = RedirectResponse(_zoom_url(owner, state, verifier), status_code=303, headers={
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    _set_proof(response, "zoom", state, verifier, settings.zoom_redirect_url)
    return response


@router.get("/{service}/redirect")
async def callback(service: Service, request: BrowserRequest, state: str = "", code: str = "",
                   db=Depends(get_db_session)):
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    cookie = _cookie_name(service, state)
    browser = request.cookies.get(cookie, "")
    public_zoom = service == "zoom" and settings.zoom_uses_pkce
    if not state or not browser:
        return HTMLResponse("This browser has no matching sign-in cookie. Close the popup and start a new "
                            "connection in Settings in the same browser.", 400,
                            headers=headers)
    owner = await db.scalar(delete(ConnectionRequest).where(
        ConnectionRequest.state_hash == digest(state), ConnectionRequest.provider == service,
        ConnectionRequest.browser_hash == digest(browser),
        ConnectionRequest.expires > int(time.time())).returning(ConnectionRequest.owner))
    await db.commit()
    if not owner or not owner.startswith("hr:"):
        return HTMLResponse("This connection expired or was already used. Close this window and retry in Settings.",
                            400, headers=headers)
    exchange, identify = ((_exchange_zoom_code_for_token, _fetch_zoom_user_email) if service == "zoom"
                          else (_exchange_google_code_for_token, _fetch_google_user_email))
    failure = "Authorization was cancelled or the provider returned no code."
    try:
        if not code:
            raise ValueError()
        failure = "The provider could not exchange the authorization code. Start a fresh connection."
        args = (code, browser) if public_zoom else (code,)
        tokens = await asyncio.to_thread(exchange, *args)
        failure = "Could not read the account email. Check the provider's profile and email permissions."
        email = await asyncio.to_thread(identify, tokens["access_token"])
        if not email:
            raise ValueError()
        failure = "Could not save the connection. Check offline access and try again."
        await save_grant(db, owner, service, email, tokens)
        response = HTMLResponse("Connected. You can close this window.<script>window.close()</script>")
    except Exception:
        await db.rollback()
        response = HTMLResponse(failure + " Close this window to return to Settings.", 400)
    response.delete_cookie(cookie, path=request.url.path)
    response.headers.update(headers)
    return response
