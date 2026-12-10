"""Service configuration, loaded from environment variables (and ai-service/.env in development)."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    environment: str = "development"
    # Shared secret the Node backend sends in X-Internal-Key. Required in production.
    internal_api_key: str | None = None

    # Gemini (Google AI Studio key: https://aistudio.google.com/apikey)
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    gemini_chat_model: str | None = None  # defaults to gemini_model
    gemini_embedding_model: str = "gemini-embedding-001"
    embedding_dimensions: int = 768
    llm_timeout_seconds: float = 90.0
    # Optional USD prices per 1M tokens, used only to REPORT cost per invoice. Left unset => cost not reported.
    gemini_input_price_per_m: float | None = None
    gemini_output_price_per_m: float | None = None

    # Optional Tesseract OCR fallback (binary must be installed on the host).
    tesseract_cmd: str | None = None
    ocr_languages: str = "eng"

    max_file_mb: float = 10.0
    max_pdf_pages: int = 10

    @property
    def llm_configured(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
