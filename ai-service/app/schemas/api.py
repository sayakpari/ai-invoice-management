"""Request/response models of the internal HTTP API."""
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.invoice import CamelModel, InvoiceData


class ExtractionResponse(CamelModel):
    invoice: InvoiceData
    method: Literal["llm_vision", "pdf_text", "ocr"]
    model: str | None = None
    confidence: float
    field_confidence: dict[str, float] = Field(default_factory=dict)
    uncertain_fields: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    document_text: str | None = None
    duration_ms: int
    usage: dict[str, Any] | None = None  # tokens and (optional) estimated cost


class ValidationContext(CamelModel):
    business_gstin: str | None = None
    today: str | None = None


class ValidateRequest(CamelModel):
    invoice: InvoiceData
    context: ValidationContext = Field(default_factory=ValidationContext)


class ValidationIssue(CamelModel):
    code: str
    severity: Literal["error", "warning", "info"]
    category: Literal["arithmetic", "compliance", "data_quality"]
    field: str | None = None
    message: str
    expected: int | float | str | None = None
    actual: int | float | str | None = None
    difference: int | float | None = None


class ValidateResponse(CamelModel):
    status: Literal["passed", "warnings", "errors"]
    issues: list[ValidationIssue]
    transaction_type: Literal["intra_state", "inter_state", "unknown"]
    disclaimer: str


class EmbedRequest(CamelModel):
    texts: list[str] = Field(min_length=1, max_length=100)
    task_type: Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"] = "RETRIEVAL_DOCUMENT"


class EmbedResponse(CamelModel):
    model: str
    dimensions: int
    vectors: list[list[float]]


Intent = Literal[
    "outstanding", "overdue_invoices", "due_soon", "spend_summary", "invoice_search", "top_vendors",
    "gst_summary", "invoice_lookup", "payments_summary", "document_search", "help", "unsupported",
]


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=2000)


class QueryPlan(CamelModel):
    """Whitelisted, structured query plan. It never contains a business id: scoping is the backend's job."""

    intent: Intent
    vendor_name: str | None = None
    date_from: str | None = None
    date_to: str | None = None
    min_amount: int | None = Field(default=None, ge=0)  # paise
    max_amount: int | None = Field(default=None, ge=0)
    invoice_number: str | None = None
    metric: Literal["invoiced", "paid", "outstanding"] | None = None
    days: int | None = Field(default=None, ge=1, le=90)
    limit: int | None = Field(default=None, ge=1, le=50)
    search_query: str | None = None


class PlanRequest(CamelModel):
    question: str = Field(min_length=1, max_length=1000)
    today: str
    vendors: list[str] = Field(default_factory=list, max_length=500)
    history: list[ChatTurn] = Field(default_factory=list, max_length=12)


class PlanResponse(CamelModel):
    plan: QueryPlan
    planner: Literal["llm", "rules"]


class AnswerRequest(CamelModel):
    question: str = Field(max_length=1000)
    today: str | None = None
    plan: dict[str, Any] = Field(default_factory=dict)
    facts: dict[str, Any]
    snippets: list[dict[str, Any]] = Field(default_factory=list, max_length=20)
    history: list[ChatTurn] = Field(default_factory=list, max_length=12)


class AnswerResponse(CamelModel):
    answer: str
    mode: Literal["llm", "template"]
    grounded: bool
    rejected_reason: str | None = None
