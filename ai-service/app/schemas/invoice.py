"""Canonical invoice data contract shared with the Node backend.

Wire format: camelCase keys, amounts as INTEGER PAISE, dates as "YYYY-MM-DD", missing values as null.
"""
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")


class Party(CamelModel):
    name: str | None = None
    gstin: str | None = None
    address: str | None = None
    email: str | None = None
    phone: str | None = None


class LineItem(CamelModel):
    description: str | None = None
    hsn_sac: str | None = None
    quantity: float | None = None
    unit: str | None = None
    unit_price: int | None = None  # paise
    tax_rate: float | None = Field(default=None, ge=0, le=100)  # percent
    taxable_value: int | None = None  # paise
    line_total: int | None = None  # paise


class InvoiceData(CamelModel):
    vendor: Party = Field(default_factory=Party)
    customer: Party = Field(default_factory=Party)
    invoice_number: str | None = None
    invoice_date: str | None = None
    due_date: str | None = None
    payment_terms: str | None = None
    po_number: str | None = None
    place_of_supply: str | None = None
    currency: str = "INR"
    subtotal: int | None = None
    discount: int | None = None
    taxable_value: int | None = None
    cgst: int | None = None
    sgst: int | None = None
    igst: int | None = None
    cess: int | None = None
    other_charges: int | None = None
    round_off: int | None = None
    grand_total: int | None = None
    items: list[LineItem] = Field(default_factory=list)

    def wire(self) -> dict:
        return self.model_dump(by_alias=True)


# Field paths used for confidence/uncertainty reporting (dot paths in camelCase, matching the UI).
KEY_FIELDS = ["vendor.name", "vendor.gstin", "invoiceNumber", "invoiceDate", "taxableValue", "grandTotal"]
ALL_FIELDS = KEY_FIELDS + [
    "vendor.address", "customer.name", "customer.gstin", "dueDate", "paymentTerms", "poNumber", "placeOfSupply",
    "subtotal", "discount", "cgst", "sgst", "igst", "cess", "otherCharges", "roundOff", "items",
]
