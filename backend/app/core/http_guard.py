"""Request bounds, admission limits and route-level latency measurements."""
import time
from ipaddress import ip_address, ip_network
from hashlib import sha256
import uuid
from collections import OrderedDict

import structlog
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse


class HTTPGuard:
    def __init__(self, app, settings):
        self.app, self.settings = app, settings
        self.windows = OrderedDict()
        self.campuses = [ip_network(net) for net in getattr(settings, "campus_networks", "").split(",") if net]

    def campus(self, ip):
        try:
            address = ip_address(ip)
        except ValueError:
            return False
        return any(address in net for net in self.campuses)

    def limit_for(self, path):
        category, limit = "writes", 180
        if path.endswith(("/login", "/setup")):
            category, limit = "auth", 15
        elif path.endswith(("/apply", "/resume-upload")):
            category, limit = ("apply" if path.endswith("/apply") else "upload"), 10
        elif path.endswith("/evaluate"):
            category, limit = "code", 30
        elif "questions" in path or "/jobs" in path:
            category, limit = "generation", 20
        return category, limit

    def admit(self, ip, path):
        return self.count(ip, *self.limit_for(path))

    def count(self, ip, category, limit):
        now = int(time.monotonic() // 60)
        key = (category, ip)
        window, count = self.windows.get(key, (now, 0))
        count = count + 1 if window == now else 1
        self.windows[key] = now, count
        self.windows.move_to_end(key)
        if len(self.windows) > 16384:
            self.windows.popitem(last=False)
        return count <= limit

    async def allow(self, ip, path, headers):
        category, limit = self.limit_for(path)
        if self.settings.distributed:
            from app.core.coordination import admit as check
        else:
            async def check(address, group, maximum):
                return self.count(address, group, maximum)

        if category in ("apply", "upload") and self.campus(ip):
            token = headers.get("idempotency-key", "")
            if 8 <= len(token) <= 128:
                if not await check(ip, category, self.settings.campus_apply_rpm):
                    return False
                fingerprint = sha256(token.encode()).hexdigest()
                return await check(fingerprint, category + "-retry", 5)
        if self.settings.distributed:
            return await check(ip, category, limit)
        return self.admit(ip, path)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        started = time.monotonic()
        rid = uuid.uuid4().hex
        scope.setdefault("state", {})["request_id"] = rid
        method, path = scope["method"], scope["path"].rstrip("/")
        limit = self.settings.max_request_bytes
        application = method == "POST" and path.endswith("/apply")
        if application:
            limit = min(limit, 9 * 1024 * 1024)
        if "/auth/" in path:
            limit = min(limit, 16384)
        total = 0

        async def limited():
            nonlocal total
            part = await receive()
            total += len(part.get("body", b""))
            if total > limit:
                raise HTTPException(413, "Request too large.")
            return part

        async def respond(message):
            if message["type"] == "http.response.start":
                if application:
                    from app.services.maintenance import record_submission
                    record_submission(message["status"], time.monotonic() - started)
                if self.settings.production and path not in ("/health", "/ready", "/worker-health"):
                    structlog.get_logger().info(
                        "http_response_start", request_id=rid, method=method,
                        route=getattr(scope.get("route"), "path", "unmatched"),
                        status=message["status"], elapsed_ms=round((time.monotonic() - started) * 1000),
                    )
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = rid
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "no-referrer"
                headers["X-Frame-Options"] = "DENY"
                headers.setdefault("Cache-Control", "no-store")
                if self.settings.production:
                    headers["Strict-Transport-Security"] = "max-age=31536000"
            await send(message)

        expensive_read = method == "GET" and path.endswith(("/resume-questions", "/auth-url", "/resume"))
        if expensive_read or method in {"POST", "PUT", "PATCH", "DELETE"}:
            length = Headers(scope=scope).get("content-length", "0")
            if not length.isascii() or not length.isdecimal() or len(length)>12 or int(length)>limit:
                return await JSONResponse({"message":"Request too large.", "code":"size_limit","requestId":rid}, 413)(scope, receive, respond)
            ip = (scope.get("client") or ("unknown",))[0]
            from app.core import coordination
            try:
                accepted = await self.allow(ip, path, Headers(scope=scope))
            except coordination.RedisError:
                return await JSONResponse({"message": "Admission unavailable", "requestId": rid},
                                          503, headers={"Retry-After":"3"})(scope, receive, respond)
            if not accepted:
                return await JSONResponse({"message":"Too many requests. Please wait a minute.", "code":"rate_limit","requestId":rid},
                                          429, headers={"Retry-After":"60"})(scope, receive, respond)
        with structlog.contextvars.bound_contextvars(request_id=rid):
            await self.app(scope, limited, respond)
