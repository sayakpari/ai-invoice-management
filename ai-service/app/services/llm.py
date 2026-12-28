"""Thin wrapper around the Gemini API (google-genai SDK).

Everything provider-specific lives here, so another vision-capable provider can be swapped in by
implementing the same three methods. Tests replace `get_llm()` with a fake.
"""
import logging
import math
import time
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from app.core.config import get_settings
from app.core.errors import ProviderError, ProviderUnavailable

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

# Google answers 503 when a model is overloaded, usually for a few seconds. Reading a document waits this long
# before each new try. Other errors, such as 429 (limit reached), are never retried.
BUSY_RETRY_DELAYS = (2.0, 6.0)


class LLMResult:
    def __init__(self, parsed, usage: dict, model: str):
        self.parsed = parsed
        self.usage = usage
        self.model = model


class GeminiLLM:
    def __init__(self, settings):
        from google import genai  # imported lazily: tests and keyless setups never load the SDK

        self.settings = settings
        self.client = genai.Client(api_key=settings.gemini_api_key)

    def _usage(self, resp, started: float) -> dict:
        meta = getattr(resp, "usage_metadata", None)
        inp = getattr(meta, "prompt_token_count", None) or 0
        out = (getattr(meta, "candidates_token_count", None) or 0) + (getattr(meta, "thoughts_token_count", None) or 0)
        usage = {"inputTokens": inp, "outputTokens": out, "latencyMs": int((time.perf_counter() - started) * 1000)}
        s = self.settings
        if s.gemini_input_price_per_m is not None and s.gemini_output_price_per_m is not None:
            usage["estimatedCostUsd"] = round(inp / 1e6 * s.gemini_input_price_per_m + out / 1e6 * s.gemini_output_price_per_m, 6)
        return usage

    def generate_json(self, *, contents: list, schema: type[T], system: str, model: str | None = None, timeout_seconds: float | None = None) -> LLMResult:
        from google.genai import errors, types

        model = model or self.settings.gemini_model
        started = time.perf_counter()
        remaining = timeout_seconds or self.settings.llm_timeout_seconds  # shared by all tries
        # The assistant passes its own short limit and has a rule-based fallback, so only documents are retried.
        delays = list(BUSY_RETRY_DELAYS) if timeout_seconds is None else []
        while True:
            attempt_started = time.perf_counter()
            try:
                resp = self.client.models.generate_content(
                    model=model,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        system_instruction=system,
                        response_mime_type="application/json",
                        response_json_schema=schema.model_json_schema(),
                        http_options=types.HttpOptions(timeout=int(remaining * 1000)),
                    ),
                )
                break
            except errors.APIError as e:
                delay = delays.pop(0) if delays and getattr(e, "code", None) == 503 else None
                if delay is not None:
                    remaining -= time.perf_counter() - attempt_started + delay
                if delay is None or remaining < 10:  # too little time left for a useful try
                    raise ProviderError(f"Gemini API error {getattr(e, 'code', '')}: {getattr(e, 'message', str(e))[:200]}") from e
                logger.info("Gemini is busy (503); trying again in %.0f s", delay)
                time.sleep(delay)
            except Exception as e:  # network/timeouts
                raise ProviderError(f"Gemini request failed: {type(e).__name__}") from e
        text = resp.text or ""
        try:
            parsed = schema.model_validate_json(text)
        except ValidationError as e:
            raise ProviderError(f"Model output did not match the expected schema ({len(e.errors())} errors)") from e
        return LLMResult(parsed, self._usage(resp, started), _answered_by(resp, model))

    def generate_text(self, *, contents: list, system: str, model: str | None = None) -> LLMResult:
        from google.genai import errors, types

        model = model or self.settings.gemini_chat_model or self.settings.gemini_model
        started = time.perf_counter()
        try:
            resp = self.client.models.generate_content(
                model=model, contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=system, max_output_tokens=800,
                    http_options=types.HttpOptions(timeout=int(self.settings.chat_llm_timeout_seconds * 1000)),
                ),
            )
        except errors.APIError as e:
            raise ProviderError(f"Gemini API error {getattr(e, 'code', '')}") from e
        except Exception as e:
            raise ProviderError(f"Gemini request failed: {type(e).__name__}") from e
        return LLMResult((resp.text or "").strip(), self._usage(resp, started), _answered_by(resp, model))

    def embed(self, texts: list[str], task_type: str) -> tuple[str, list[list[float]]]:
        from google.genai import errors, types

        s = self.settings
        try:
            resp = self.client.models.embed_content(
                model=s.gemini_embedding_model, contents=texts,
                config=types.EmbedContentConfig(
                    task_type=task_type, output_dimensionality=s.embedding_dimensions,
                    http_options=types.HttpOptions(timeout=int(s.chat_llm_timeout_seconds * 1000)),
                ),
            )
        except errors.APIError as e:
            raise ProviderError(f"Embedding API error {getattr(e, 'code', '')}") from e
        except Exception as e:
            raise ProviderError(f"Embedding request failed: {type(e).__name__}") from e
        vectors = [_normalize(list(e.values)) for e in resp.embeddings]
        return s.gemini_embedding_model, vectors


def _answered_by(resp, requested: str) -> str:
    """The model that really answered: Google silently redirects retired models to newer ones."""
    return getattr(resp, "model_version", None) or requested


def _normalize(v: list[float]) -> list[float]:
    """Truncated (Matryoshka) embeddings must be re-normalised for cosine similarity."""
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


_instance = None


def get_llm():
    """Return the configured LLM client, or None when no provider key is configured."""
    global _instance
    settings = get_settings()
    if not settings.llm_configured:
        return None
    if _instance is None:
        _instance = GeminiLLM(settings)
    return _instance


def require_llm():
    llm = get_llm()
    if llm is None:
        raise ProviderUnavailable("No LLM provider configured (set GEMINI_API_KEY)")
    return llm
