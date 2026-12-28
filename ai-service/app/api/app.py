"""FastAPI application factory."""
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.core.config import get_settings
from app.core.errors import ProcessingError

log = logging.getLogger("ai-service")


def create_app() -> FastAPI:
    settings = get_settings()
    errors = settings.config_errors()
    if errors:
        # Fail at startup instead of serving an unprotected internal API.
        raise RuntimeError("Refusing to start - invalid configuration: " + "; ".join(errors))
    app = FastAPI(
        title="AI Invoice Intelligence — AI service",
        version="1.0.0",
        # Interactive docs only outside production (this is an internal service).
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    @app.exception_handler(ProcessingError)
    async def processing_error(_req: Request, exc: ProcessingError):
        return JSONResponse(status_code=exc.status_code, content={"detail": {"code": exc.code, "message": exc.message}})

    @app.exception_handler(RequestValidationError)
    async def validation_error(_req: Request, exc: RequestValidationError):
        errors = [{"loc": list(e.get("loc", [])), "msg": e.get("msg")} for e in exc.errors()[:20]]
        return JSONResponse(status_code=422, content={"detail": {"code": "INVALID_REQUEST", "message": "Request validation failed", "errors": errors}})

    @app.exception_handler(Exception)
    async def unhandled(_req: Request, exc: Exception):
        log.exception("Unhandled error")  # full trace in logs only, never in the response
        return JSONResponse(status_code=500, content={"detail": {"code": "INTERNAL_ERROR", "message": "Unexpected error in AI service"}})

    app.include_router(router)
    return app
