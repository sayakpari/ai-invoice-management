"""Schema the vision LLM must fill (constrained JSON output).

Amounts are rupees as plain numbers (what appears on the document); conversion to exact paise
happens in code with Decimal — the model is never asked to do arithmetic or unit conversion.
"""
from pydantic import BaseModel, Field


class LLMParty(BaseModel):
    name: str | None = None
    gstin: str | None = None
    address: str | None = None
    email: str | None = None
    phone: str | None = None


class LLMLineItem(BaseModel):
    description: str | None = None
    hsn_sac: str | None = None
    quantity: float | None = None
    unit: str | None = None
    unit_price: float | None = None
    tax_rate_percent: float | None = None
    taxable_value: float | None = None
    line_total: float | None = None


class LLMFieldConfidence(BaseModel):
    field: str = Field(description="Field path, e.g. 'invoice_number', 'vendor.gstin', 'grand_total'")
    confidence: float = Field(ge=0, le=1)


class LLMInvoiceExtraction(BaseModel):
    is_invoice: bool = Field(description="False if the document is not an invoice/bill (e.g. a photo, letter, receipt-less image)")
    document_type: str | None = Field(default=None, description="e.g. 'tax invoice', 'bill of supply', 'proforma', 'receipt'")
    vendor: LLMParty = Field(default_factory=LLMParty, description="The SELLER / supplier issuing the invoice")
    customer: LLMParty = Field(default_factory=LLMParty, description="The BUYER / bill-to party")
    invoice_number: str | None = None
    invoice_date: str | None = Field(default=None, description="ISO format YYYY-MM-DD")
    due_date: str | None = Field(default=None, description="ISO format YYYY-MM-DD, only if printed")
    payment_terms: str | None = None
    po_number: str | None = None
    place_of_supply: str | None = None
    subtotal: float | None = None
    discount: float | None = None
    taxable_value: float | None = None
    cgst: float | None = None
    sgst: float | None = None
    igst: float | None = None
    cess: float | None = None
    other_charges: float | None = None
    round_off: float | None = None
    grand_total: float | None = None
    items: list[LLMLineItem] = Field(default_factory=list)
    field_confidence: list[LLMFieldConfidence] = Field(default_factory=list)
    uncertain_fields: list[str] = Field(default_factory=list, description="Fields that were blurry, cut off, handwritten or ambiguous")
    notes: str | None = Field(default=None, description="Short note on legibility problems, if any")
