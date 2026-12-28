"""HTTP API: authentication, request validation, response shapes and error format."""
from tests.conftest import KEY, STANDARD_INVOICE_LINES, make_pdf


def test_health_is_public_and_reports_capabilities(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "llmConfigured": False, "model": None, "ocrAvailable": False}


def test_v1_endpoints_require_the_internal_key(client):
    assert client.post("/v1/validate", json={"invoice": {}}).status_code == 401
    assert client.post("/v1/validate", json={"invoice": {}}, headers={"X-Internal-Key": "wrong"}).status_code == 401
    assert client.post("/v1/validate", json={"invoice": {}}, headers=KEY).status_code == 200


def test_extract_endpoint_returns_camelcase_paise_contract(client):
    r = client.post("/v1/extract", headers=KEY, files={"file": ("inv.pdf", make_pdf(STANDARD_INVOICE_LINES), "application/pdf")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["method"] == "pdf_text"
    assert body["invoice"]["grandTotal"] == 1_180_000
    assert body["invoice"]["vendor"]["gstin"] == "27AAPFU0939F1ZV"
    assert set(body) >= {"invoice", "method", "model", "confidence", "fieldConfidence", "uncertainFields", "warnings", "documentText", "durationMs"}


def test_extract_errors_use_the_code_message_shape(client):
    r = client.post("/v1/extract", headers=KEY, files={"file": ("x.pdf", b"not a pdf at all", "application/pdf")})
    assert r.status_code == 415
    assert r.json() == {"detail": {"code": "UNSUPPORTED_FILE", "message": "File is not a valid PDF, JPEG or PNG"}}
    empty = client.post("/v1/extract", headers=KEY, files={"file": ("x.pdf", b"", "application/pdf")})
    assert empty.json()["detail"]["code"] == "EMPTY_FILE"


def test_oversized_upload_is_rejected(client, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "max_file_mb", 0.001)
    r = client.post("/v1/extract", headers=KEY, files={"file": ("x.pdf", make_pdf(STANDARD_INVOICE_LINES), "application/pdf")})
    assert r.status_code == 413 and r.json()["detail"]["code"] == "FILE_TOO_LARGE"


def test_validate_endpoint(client):
    inv = {"invoiceNumber": "A", "invoiceDate": "2026-11-01", "vendor": {"name": "V", "gstin": "27AAPFU0939F1ZV"},
           "taxableValue": 1_000_000, "cgst": 90_000, "sgst": 90_000, "grandTotal": 1_200_000}
    r = client.post("/v1/validate", headers=KEY, json={"invoice": inv, "context": {"businessGstin": None, "today": "2026-12-10"}})
    body = r.json()
    assert body["status"] == "errors"
    total = next(i for i in body["issues"] if i["code"] == "TOTAL_MISMATCH")
    assert total["difference"] == 20_000 and total["category"] == "arithmetic"


def test_malformed_requests_get_a_clean_422(client):
    r = client.post("/v1/validate", headers=KEY, json={"invoice": {"grandTotal": "lots"}})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "INVALID_REQUEST"
    r2 = client.post("/v1/chat/plan", headers=KEY, json={"question": "", "today": "2026-12-10"})
    assert r2.status_code == 422


def test_embed_without_provider_is_503_so_backend_uses_keyword_search(client):
    r = client.post("/v1/embed", headers=KEY, json={"texts": ["hello"]})
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "PROVIDER_UNAVAILABLE"


def test_embed_with_provider(client, fake_llm):
    r = client.post("/v1/embed", headers=KEY, json={"texts": ["a", "b"], "taskType": "RETRIEVAL_QUERY"})
    assert r.status_code == 200
    assert r.json() == {"model": "fake-embedding", "dimensions": 3, "vectors": [[1.0, 0.0, 0.0], [1.0, 0.0, 0.0]]}
    assert fake_llm.calls[0]["task_type"] == "RETRIEVAL_QUERY"


def test_chat_plan_and_answer_endpoints(client):
    p = client.post("/v1/chat/plan", headers=KEY, json={"question": "Which invoices are overdue?", "today": "2026-12-10", "vendors": [], "history": []})
    assert p.json() == {"plan": {"intent": "overdue_invoices", "vendorName": None, "dateFrom": None, "dateTo": None, "minAmount": None,
                                 "maxAmount": None, "invoiceNumber": None, "metric": None, "days": None, "limit": None, "searchQuery": None},
                        "planner": "rules"}
    a = client.post("/v1/chat/answer", headers=KEY, json={"question": "q", "plan": {"intent": "help"}, "facts": {"intent": "help"}})
    assert a.status_code == 200 and a.json()["mode"] == "template"


def test_production_refuses_to_run_without_internal_key(client, monkeypatch):
    from app.core.config import get_settings

    s = get_settings()
    monkeypatch.setattr(s, "internal_api_key", None)
    monkeypatch.setattr(s, "environment", "production")
    assert client.post("/v1/validate", json={"invoice": {}}).status_code == 503


def test_service_refuses_to_start_without_key_unless_explicit_dev_or_test(monkeypatch):
    import pytest

    from app.api.app import create_app
    from app.core.config import Settings

    def settings(**kw):
        return Settings(_env_file=None, **kw)

    for env in ("", "production", "staging"):
        s = settings(environment=env, internal_api_key=None)
        monkeypatch.setattr("app.api.app.get_settings", lambda s=s: s)
        with pytest.raises(RuntimeError, match="INTERNAL_API_KEY"):
            create_app()

    for bad in ("short", "change-me-change-me-please"):
        assert settings(environment="production", internal_api_key=bad).config_errors()

    assert settings(environment="production", internal_api_key="9d2f4a7c1e8b5d3a77").config_errors() == []
    for env in ("development", "test", "Development"):
        assert settings(environment=env, internal_api_key=None).config_errors() == []


def test_key_is_enforced_when_environment_is_missing(client, monkeypatch):
    from app.core.config import get_settings

    s = get_settings()
    monkeypatch.setattr(s, "internal_api_key", None)
    monkeypatch.setattr(s, "environment", "")
    assert client.post("/v1/validate", json={"invoice": {}}).status_code == 503


def test_impossible_date_in_a_question_is_a_clear_400(client):
    body = {"question": "spend from 2026-02-31 to 2026-03-31", "today": "2026-12-10", "vendors": [], "history": []}
    r = client.post("/v1/chat/plan", headers=KEY, json=body)
    assert r.status_code == 400
    assert r.json()["detail"] == {"code": "INVALID_DATE", "message": "The date 2026-02-31 does not exist"}


def test_env_example_can_be_copied_and_used_as_is(monkeypatch):
    from pathlib import Path

    from app.core.config import Settings

    for name in ("GEMINI_INPUT_PRICE_PER_M", "GEMINI_OUTPUT_PRICE_PER_M", "ENVIRONMENT"):
        monkeypatch.delenv(name, raising=False)
    s = Settings(_env_file=Path(__file__).resolve().parents[1] / ".env.example")
    assert s.config_errors() == []
    assert s.gemini_input_price_per_m is None and s.gemini_output_price_per_m is None
    assert not s.llm_configured
