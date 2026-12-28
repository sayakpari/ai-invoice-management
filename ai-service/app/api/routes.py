"""Internal HTTP API (called only by the Node backend; protected by X-Internal-Key).

Handlers are plain `def` so FastAPI runs them in a worker thread: PDF parsing, OCR and the
synchronous Gemini SDK calls never block the event loop.
"""
from fastapi import APIRouter, Depends, File, UploadFile

from app.core.config import get_settings
from app.core.errors import ProcessingError
from app.core.security import require_internal_key
from app.extraction import ocr, pipeline
from app.rag import answer as answer_mod
from app.rag import embeddings, planner
from app.schemas.api import (
    AnswerRequest,
    AnswerResponse,
    EmbedRequest,
    EmbedResponse,
    ExtractionResponse,
    PlanRequest,
    PlanResponse,
    ValidateRequest,
    ValidateResponse,
)
from app.validation.engine import validate_invoice

router = APIRouter()
v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_internal_key)])


@router.get("/health")
def health():
    s = get_settings()
    return {
        "status": "ok",
        "llmConfigured": s.llm_configured,
        "model": s.gemini_model if s.llm_configured else None,
        "ocrAvailable": ocr.available(),
    }


@v1.post("/extract", response_model=ExtractionResponse, response_model_by_alias=True)
def extract(file: UploadFile = File(...)):
    limit = int(get_settings().max_file_mb * 1024 * 1024)
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise ProcessingError("FILE_TOO_LARGE", f"File exceeds {get_settings().max_file_mb:g} MB", 413)
    if not data:
        raise ProcessingError("EMPTY_FILE", "Uploaded file is empty", 422)
    return pipeline.extract(data)


@v1.post("/validate", response_model=ValidateResponse, response_model_by_alias=True)
def validate(req: ValidateRequest):
    return validate_invoice(req.invoice, business_gstin=req.context.business_gstin, today=req.context.today)


@v1.post("/embed", response_model=EmbedResponse, response_model_by_alias=True)
def embed(req: EmbedRequest):
    return embeddings.embed(req)


@v1.post("/chat/plan", response_model=PlanResponse, response_model_by_alias=True)
def chat_plan(req: PlanRequest):
    return planner.plan(req)


@v1.post("/chat/answer", response_model=AnswerResponse, response_model_by_alias=True)
def chat_answer(req: AnswerRequest):
    return answer_mod.answer(req)


router.include_router(v1)
