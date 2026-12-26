from __future__ import annotations

import json
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def _bounded_json(response):
    raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise RuntimeError("Provider response too large")
    return raw.decode("utf-8")


def json_request(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
    timeout: float = 30.0,
) -> dict[str, Any]:
    """Minimal JSON HTTP client using urllib."""
    data: bytes | None = None
    hdrs = dict(headers or {})
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")

    request = Request(url=url, method=method, headers=hdrs, data=data)
    try:
        with urlopen(request, timeout=timeout) as response:
            raw = _bounded_json(response)
            if not raw:
                return {}
            return json.loads(raw)
    except HTTPError as exc:
        raise ProviderHTTPError(exc.code, exc.read(16384)) from exc
    except URLError as exc:
        raise RuntimeError("Provider connection failed") from exc


class ProviderHTTPError(RuntimeError):
    """Keep HTTP and numeric provider codes without logging a private response body."""
    def __init__(self, status: int, detail: bytes = b""):
        self.status = status
        try:
            self.code = int(json.loads(detail)["code"])
        except (ValueError, KeyError, TypeError, OverflowError):
            self.code = None
        super().__init__(f"HTTP {status} (provider code {self.code})")


def http_void_request(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: float = 30.0,
    ok_status: tuple[int, ...] = (200, 204),
    ignore_status: tuple[int, ...] = (404,),
) -> None:
    """HTTP request with empty body (e.g. DELETE). Treats 404 as success if listed in ignore_status."""
    request = Request(url=url, method=method, headers=dict(headers or {}))
    try:
        with urlopen(request, timeout=timeout) as response:
            response.read(16384)
            code = response.getcode()
            if code in ok_status:
                return
            if code in ignore_status:
                return
            raise ProviderHTTPError(code)
    except HTTPError as exc:
        if exc.code in ignore_status:
            return
        raise ProviderHTTPError(exc.code, exc.read(16384)) from exc
    except URLError as exc:
        raise RuntimeError("Provider connection failed") from exc


def form_urlencoded_request(
    url: str,
    *,
    data: dict[str, str],
    basic_auth: str | None = None,
    timeout: float = 30.0,
) -> dict[str, Any]:
    from urllib.parse import urlencode

    body = urlencode(data).encode("utf-8")
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    if basic_auth:
        headers["Authorization"] = f"Basic {basic_auth}"

    request = Request(url=url, method="POST", headers=headers, data=body)
    try:
        with urlopen(request, timeout=timeout) as response:
            raw = _bounded_json(response)
            return json.loads(raw)
    except HTTPError as exc:
        raise ProviderHTTPError(exc.code, exc.read(16384)) from exc
    except URLError as exc:
        raise RuntimeError("Provider connection failed") from exc
