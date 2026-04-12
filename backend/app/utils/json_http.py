from __future__ import annotations

import json
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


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
            raw = response.read().decode("utf-8")
            if not raw:
                return {}
            return json.loads(raw)
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"HTTP {exc.code}: {detail or exc.reason}") from exc
    except URLError as exc:
        raise RuntimeError(f"Request failed: {exc.reason}") from exc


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
            response.read()
            code = response.getcode()
            if code in ok_status:
                return
            if code in ignore_status:
                return
            raise RuntimeError(f"HTTP {code}")
    except HTTPError as exc:
        if exc.code in ignore_status:
            return
        detail = exc.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"HTTP {exc.code}: {detail or exc.reason}") from exc
    except URLError as exc:
        raise RuntimeError(f"Request failed: {exc.reason}") from exc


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
            raw = response.read().decode("utf-8")
            return json.loads(raw)
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"HTTP {exc.code}: {detail or exc.reason}") from exc
    except URLError as exc:
        raise RuntimeError(f"Request failed: {exc.reason}") from exc
