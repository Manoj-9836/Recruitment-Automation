import asyncio
from pathlib import Path
from urllib.parse import unquote, urlparse

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.dependencies import AuthenticatedPrincipal, get_optional_principal
from app.api.router import api_router
from app.core import coordination
from app.core.config import get_settings
from app.core.exceptions import (
    AppException,
    app_exception_handler,
    http_exception_handler,
    unhandled_exception_handler,
    validation_exception_handler,
)
from app.core.logging import configure_logging
from app.db.models.recruitment import CandidateModel
from app.db.session import get_db_session
from app.schemas.common import HealthResponse
from app.services.database_seed import init_database


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)

    if not settings.supabase_url:
        Path(settings.local_upload_dir).mkdir(parents=True, exist_ok=True)

    app = FastAPI(
        title=settings.app_name,
        debug=False,
        version="0.1.0",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_origin_regex=None if settings.production else settings.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "If-None-Match", "Prefer"],
        expose_headers=["X-Request-ID", "Retry-After", "ETag"],
        max_age=600,
    )

    app.add_exception_handler(AppException, app_exception_handler)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)

    @app.get("/health", response_model=HealthResponse, tags=["system"])
    async def healthcheck() -> HealthResponse:
        return HealthResponse(
            status="ok",
            service=settings.app_name,
            environment=settings.app_env,
        )

    from app.core.http_guard import HTTPGuard
    from starlette.middleware.trustedhost import TrustedHostMiddleware
    app.add_middleware(HTTPGuard, settings=settings)
    if settings.production:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=[x.strip() for x in settings.trusted_hosts.split(",")])

    @app.get("/ready", tags=["system"])
    async def readiness():
        import asyncio
        from sqlalchemy import text
        from app.db.session import engine
        try:
            async with asyncio.timeout(4):
                async with engine.connect() as probe:
                    if settings.production and not settings.distributed:
                        owned = await probe.scalar(text(
                            "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' "
                            "AND pid=:pid AND classid=0 AND objid=743120208 AND granted)"
                        ), {"pid": app.state.room_pid})
                        if not owned:
                            raise RuntimeError("Room ownership lost")
                    else:
                        await probe.scalar(text("SELECT 1"))
                if settings.distributed:
                    await coordination.client.ping()
        except Exception as exc:
            raise HTTPException(503, "Service is not ready") from exc
        return {"status":"ready"}

    @app.get("/worker-health", tags=["system"])
    async def worker_health():
        from app.core.queue import workers_ready
        if not settings.embedded_workers:
            return {"status": "external"}
        if not workers_ready():
            raise HTTPException(503, "Worker unavailable")
        return {"status": "ready"}

    app.include_router(api_router)

    @app.get("/uploads/{file_path:path}", include_in_schema=False)
    async def get_uploaded_file(
        file_path: str,
    ) -> FileResponse:
        relative_path = unquote(file_path).replace("\\", "/").lstrip("/")
        if not relative_path or any(part == ".." for part in relative_path.split("/")):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

        if not relative_path.startswith(settings.supabase_jd_bucket + "/") or not relative_path.lower().endswith(".pdf"):
            raise HTTPException(404, "File not found")
        upload_root = Path(settings.local_upload_dir).resolve()
        target = (upload_root / relative_path).resolve()
        if upload_root not in target.parents or not target.is_file():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

        return FileResponse(target, filename=target.name, media_type="application/pdf")

    @app.on_event("startup")
    async def startup_event() -> None:
        from app.db.session import engine
        from app.services.candidate_events import listen_postgres
        await init_database()
        await coordination.connect()
        if settings.production and not settings.distributed:
            # Native signaling rooms live in process memory. Reject split deployments.
            from sqlalchemy import text
            guard = await engine.connect()
            try:
                if not await guard.scalar(text("SELECT pg_try_advisory_lock(743120208)")):
                    raise RuntimeError("Another HireFlow instance owns the signaling rooms.")
                app.state.room_pid = await guard.scalar(text("SELECT pg_backend_pid()"))
                await guard.commit()
            except BaseException:
                await guard.close()
                raise
            app.state.room_guard = guard
        from app.core.queue import start_workers
        if settings.embedded_workers:
            start_workers()
        if engine.dialect.name == "postgresql":
            app.state.candidate_listener = asyncio.create_task(listen_postgres(engine))

    @app.on_event("shutdown")
    async def shutdown_event() -> None:
        from app.core.queue import stop_workers
        from app.db.session import engine
        listener = getattr(app.state, "candidate_listener", None)
        if listener:
            listener.cancel()
            await asyncio.gather(listener, return_exceptions=True)
        await stop_workers()
        await coordination.close()
        from app.db.session import reporting_engine
        if reporting_engine is not engine:
            await reporting_engine.dispose()
        if settings.production and hasattr(app.state, "room_guard"):
            await app.state.room_guard.invalidate()
            await app.state.room_guard.close()
        await engine.dispose()

    return app


app = create_app()
