"""Internal authentication: only the Node backend (holding the shared secret) may call this service."""
import hmac

from fastapi import Header, HTTPException, status

from app.core.config import get_settings


async def require_internal_key(x_internal_key: str | None = Header(default=None)) -> None:
    settings = get_settings()
    expected = settings.internal_api_key
    if not expected:
        if not settings.is_dev_or_test:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "INTERNAL_API_KEY is not configured")
        return  # explicit ENVIRONMENT=development/test only: no key configured => open locally
    if not x_internal_key or not hmac.compare_digest(x_internal_key, expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid internal API key")
