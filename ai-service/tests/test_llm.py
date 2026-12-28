"""Gemini wrapper (app/services/llm.py) with a stand-in client: nothing here calls Google."""
from types import SimpleNamespace

import pytest
from pydantic import BaseModel

from app.core.config import Settings
from app.core.errors import ProviderError
from app.services.llm import GeminiLLM


class Answer(BaseModel):
    value: int


def make_llm(text='{"value": 1}', model_version="gemini-3.5-flash-lite", error=None):
    calls = []

    def generate_content(**kw):
        calls.append(kw)
        if error:
            raise error
        return SimpleNamespace(text=text, usage_metadata=None, model_version=model_version)

    llm = GeminiLLM.__new__(GeminiLLM)  # skip __init__: no real client is created
    llm.settings = Settings(_env_file=None, gemini_model="requested-model")
    llm.client = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    return llm, calls


def test_reports_the_model_that_really_answered():
    llm, calls = make_llm()
    assert llm.generate_json(contents=["x"], schema=Answer, system="s").model == "gemini-3.5-flash-lite"
    assert llm.generate_text(contents=["x"], system="s").model == "gemini-3.5-flash-lite"
    assert [c["model"] for c in calls] == ["requested-model", "requested-model"]
    unnamed, _ = make_llm(model_version=None)
    assert unnamed.generate_text(contents=["x"], system="s").model == "requested-model"


def test_does_not_send_sampling_settings_google_has_retired():
    llm, calls = make_llm()
    llm.generate_json(contents=["x"], schema=Answer, system="s")
    llm.generate_text(contents=["x"], system="s")
    for call in calls:
        assert call["config"].temperature is None and call["config"].top_p is None and call["config"].top_k is None


def test_assistant_calls_give_up_before_the_backend_does():
    llm, calls = make_llm()
    llm.generate_json(contents=["x"], schema=Answer, system="s")
    llm.generate_json(contents=["x"], schema=Answer, system="s", timeout_seconds=25)
    llm.generate_text(contents=["x"], system="s")
    assert [c["config"].http_options.timeout for c in calls] == [90000, 25000, 25000]


def test_default_model_is_not_a_retired_one():
    assert Settings(_env_file=None).gemini_model == "gemini-3.5-flash-lite"


def test_wrong_json_is_a_provider_error():
    llm, _ = make_llm(text='{"value": "abc"}')
    with pytest.raises(ProviderError):
        llm.generate_json(contents=["x"], schema=Answer, system="s")


def test_automated_tests_cannot_reach_gemini():
    from app.core.config import get_settings
    from app.services.llm import get_llm

    assert not get_settings().llm_configured and get_llm() is None  # a key in ai-service/.env is ignored
    with pytest.raises(AssertionError, match="never call Gemini"):
        GeminiLLM(Settings(_env_file=None, gemini_api_key="any-key"))
