from fastapi import Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.schemas.common import ErrorResponse


class AppException(Exception):
    def __init__(
        self,
        *,
        code: str,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        details: dict | list | str | None = None,
    ) -> None:
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details
        super().__init__(message)


async def app_exception_handler(_: Request, exc: AppException) -> JSONResponse:
    payload = ErrorResponse(code=exc.code, message=exc.message, details=exc.details)
    return JSONResponse(status_code=exc.status_code, content=payload.model_dump())


async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    message = str(exc.detail) if exc.status_code < 500 or exc.status_code in (502,503,504) else "Request failed"
    return JSONResponse(status_code=exc.status_code, headers=exc.headers, content={
        "code": "http_error", "message": message, "requestId": getattr(request.state, "request_id", None),
    })


async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    fields = [{"field": ".".join(map(str, e.get("loc", ()))), "code": e.get("type", "invalid")}
              for e in exc.errors()[:20]]
    return JSONResponse(status_code=422, content={"code":"validation_error", "message":"Check the submitted fields.",
        "details":fields, "requestId":getattr(request.state, "request_id", None)})


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    import logging
    request_id = getattr(request.state, "request_id", None)
    logging.getLogger(__name__).error("Unhandled request error %s (%s)", type(exc).__name__, request_id)
    return JSONResponse(status_code=500, content={"code":"internal_server_error",
        "message":"An unexpected error occurred", "requestId":request_id})
