"""Short-lived browser uploads to one server-selected private storage object."""
import hashlib
import time
from urllib.parse import parse_qs, quote, urlparse
from uuid import uuid4

import httpx
import jwt
from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.core.config import get_settings

MAX_DOCUMENT = 8 * 1024 * 1024
AUDIENCE = "hireflow-resume-upload"


class UploadSpec(BaseModel):
    size: int = Field(gt=0, le=MAX_DOCUMENT)
    sha256: str = Field(pattern="^[a-f0-9]{64}$")


def identity(job_id, token):
    return "apply:" + hashlib.sha256(f"{job_id}:{token}".encode()).hexdigest()


def storage():
    settings = get_settings()
    if not settings.direct_resume_uploads:
        raise HTTPException(409, "Use a multipart upload for this installation.")
    secret = settings.supabase_service_role_key
    return (settings.supabase_url.rstrip("/") + "/storage/v1/object",
            {"apikey": secret, "Authorization": "Bearer " + secret})


def object_name(job, request_key, nonce):
    candidate = "cand-" + hashlib.sha256(identity(job, request_key).encode()).hexdigest()[:24]
    path = f"{get_settings().supabase_application_bucket}/applications/{job}/{candidate}/resume-{nonce}.pdf"
    return candidate, quote(path)


async def sign(job, request_key, spec):
    base, headers = storage()
    nonce = uuid4().hex
    _, path = object_name(job, request_key, nonce)
    endpoint = base + "/upload/sign/" + path
    try:
        async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
            resp = await client.post(endpoint, headers=headers, json={})
            resp.raise_for_status()
            token = parse_qs(urlparse(resp.json()["url"]).query)["token"][0]
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise HTTPException(503, "Could not prepare the resume upload.") from exc
    ticket = jwt.encode(dict(aud=AUDIENCE, sub=identity(job, request_key), nonce=nonce,
                             exp=int(time.time()) + 900, **spec.model_dump()),
                        get_settings().jwt_secret_key, algorithm="HS256")
    return {"url": endpoint + "?token=" + quote(token, safe=""), "ticket": ticket}


def resolve(job, request_key, ticket):
    base, _ = storage()
    try:
        claims = jwt.decode(ticket, get_settings().jwt_secret_key, algorithms=["HS256"],
                            audience=AUDIENCE, options={"require": ["exp", "sub", "nonce", "size", "sha256"]})
    except jwt.InvalidTokenError as exc:
        raise HTTPException(422, "Invalid or expired upload. Select the resume again.") from exc
    if not request_key or claims["sub"] != identity(job, request_key):
        raise HTTPException(409, "Upload does not match this submission.")
    candidate, path = object_name(job, request_key, claims["nonce"])
    return candidate, base + "/authenticated/" + path, claims


async def verify(url, size):
    # Check only the header here. The worker verifies the entire digest before AI.
    _, headers = storage()
    headers["Range"] = "bytes=0-1023"
    try:
        async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
            async with client.stream("GET", url, headers=headers) as response:
                response.raise_for_status()
                total = response.headers.get("content-range", "").split("/")[-1] if response.status_code == 206 else response.headers.get("content-length")
                if total != str(size):
                    raise HTTPException(422, "Uploaded resume size mismatch.")
                prefix = await anext(response.aiter_bytes(1024), b"")
                if b"%PDF-" not in prefix:
                    raise HTTPException(422, "Upload a PDF resume.")
    except httpx.HTTPError as exc:
        raise HTTPException(503, "Could not verify the uploaded resume. Retry the upload.") from exc
