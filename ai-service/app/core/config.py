"""Service configuration, loaded from environment variables (and ai-service/.env in development)."""
import re
from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    # Must be set EXPLICITLY to "development" or "test" to run without INTERNAL_API_KEY.
    # Missing or any other value (e.g. "production", "staging") requires a real key.
    environment: str = ""
    # Shared secret the Node backend sends in X-Internal-Key. Required in production.
    internal_api_key: str | None = None

    # Gemini (Google AI Studio key: https://aistudio.google.com/apikey)
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_chat_model: str | None = None  # defaults to gemini_model
    gemini_embedding_model: str = "gemini-embedding-001"
    embedding_dimensions: int = 768
    llm_timeout_seconds: float = 90.0  # reading a document
    chat_llm_timeout_seconds: float = 25.0  # each assistant step; then the rule-based fallback answers
    # Optional USD prices per 1M tokens, used only to REPORT cost per invoice. Left unset => cost not reported.
    gemini_input_price_per_m: float | None = None
    gemini_output_price_per_m: float | None = None

    # Optional Tesseract OCR fallback (binary must be installed on the host).
    tesseract_cmd: str | None = None
    ocr_languages: str = "eng"

    max_file_mb: float = 10.0
    max_pdf_pages: int = 10

    @field_validator("gemini_input_price_per_m", "gemini_output_price_per_m", mode="before")
    @classmethod
    def _blank_price_is_unset(cls, v):
        """.env.example leaves these blank (KEY=), which arrives as an empty string."""
        return None if isinstance(v, str) and not v.strip() else v

    @property
    def llm_configured(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def is_dev_or_test(self) -> bool:
        return self.environment.lower() in ("development", "test")

    def config_errors(self) -> list[str]:
        """Problems that must stop the service from starting (empty list = OK)."""
        errors = []
        if not self.is_dev_or_test and not is_real_secret(self.internal_api_key, 16):
            errors.append(
                "INTERNAL_API_KEY must be a random value of at least 16 characters "
                "(or set ENVIRONMENT=development for local work)"
            )
        return errors


_PLACEHOLDER = re.compile(r"change[-_ ]?me|replace[-_ ]?me|your[-_ ]|placeholder|example|insecure|^x+$", re.I)


def is_real_secret(value: str | None, min_length: int) -> bool:
    return bool(value) and len(value) >= min_length and not _PLACEHOLDER.search(value)


@lru_cache
def get_settings() -> Settings:
    return Settings()
