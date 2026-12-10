"""Embedding generation. Requires a provider: there is no fake/local embedding fallback, so the
backend knows to use keyword search instead (and says so to the user)."""
from app.core.errors import ProcessingError
from app.schemas.api import EmbedRequest, EmbedResponse
from app.services.llm import require_llm

MAX_CHARS = 8000


def embed(req: EmbedRequest) -> EmbedResponse:
    llm = require_llm()
    texts = [t[:MAX_CHARS] for t in req.texts]
    if any(not t.strip() for t in texts):
        raise ProcessingError("EMPTY_TEXT", "Cannot embed empty text", 422)
    model, vectors = llm.embed(texts, req.task_type)
    if len(vectors) != len(texts):
        raise ProcessingError("EMBEDDING_COUNT_MISMATCH", "Provider returned a different number of vectors", 502)
    return EmbedResponse(model=model, dimensions=len(vectors[0]) if vectors else 0, vectors=vectors)
