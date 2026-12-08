from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from kothaflow_backend.config import (
    AppSettings,
    PromptMode,
    DEFAULT_SYSTEM_PROMPT,
    MODE_INSTRUCTIONS,
    mode_public_list,
)
from kothaflow_backend.llm import (
    EnhancementEngine,
    LLMError,
    LLMNotConfigured,
    provider_name,
)
from kothaflow_backend.security import InMemorySecretStore
from kothaflow_backend.text_utils import (
    apply_dictionary_correction,
    build_vocabulary_terms,
    looks_bangla,
)


class MockLLMHandler(BaseHTTPRequestHandler):
    received: list[dict] = []
    response_text = "## Objective\nBuild the requested Next.js screen."
    status_code = 200

    def do_GET(self):  # noqa: N802
        if self.path.rstrip("/") != "/v1/models":
            self.send_error(404)
            return
        body = json.dumps(
            {
                "data": [
                    {"id": "mock/alpha"},
                    {"id": "mock/beta"},
                ]
            }
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("content-length", "0"))
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            payload = {}
        self.__class__.received.append(
            {"path": self.path, "payload": payload, "headers": dict(self.headers)}
        )
        body = json.dumps(
            {
                "choices": [
                    {"message": {"role": "assistant", "content": self.response_text}}
                ]
            }
        ).encode("utf-8")
        self.send_response(self.status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


@pytest.fixture()
def local_llm_server():
    MockLLMHandler.received = []
    MockLLMHandler.response_text = "## Objective\nBuild the requested Next.js screen."
    MockLLMHandler.status_code = 200
    server = ThreadingHTTPServer(("127.0.0.1", 0), MockLLMHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/v1"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_all_prompt_modes_documented():
    modes = mode_public_list()
    assert {mode["id"] for mode in modes} == {mode.value for mode in PromptMode}
    assert PromptMode.CUSTOM.value == "custom"
    assert "invent" in DEFAULT_SYSTEM_PROMPT
    assert "technical" in DEFAULT_SYSTEM_PROMPT.lower()
    assert "Return only the transformed prompt" in DEFAULT_SYSTEM_PROMPT
    assert "Never change the user's original intention" in DEFAULT_SYSTEM_PROMPT
    assert set(MODE_INSTRUCTIONS) == {
        PromptMode.CLEAN,
        PromptMode.PROFESSIONAL,
        PromptMode.DEVELOPER,
        PromptMode.DETAILED,
        PromptMode.ENGLISH,
        PromptMode.BANGLA,
        PromptMode.CUSTOM,
    }


def test_dictionary_correction_is_alias_only_and_preserves_surroundings():
    dictionary = [
        {
            "term": "Next.js",
            "aliases": ["next js", "nextjs"],
            "category": "Technical",
        },
        {
            "term": "TypeScript",
            "aliases": ["type script"],
            "category": "Technical",
        },
    ]
    text = "Ami next js ar nextjs use kori. type script o. next.jsx and type scripts stay."
    corrected = apply_dictionary_correction(text, dictionary)
    assert corrected.count("Next.js") == 2
    assert "TypeScript" in corrected
    assert "next.jsx" in corrected
    assert "type scripts" in corrected


def test_dictionary_vocabulary_and_bangla_detection():
    terms = build_vocabulary_terms(
        [
            {"term": "Next.js", "aliases": ["next js"]},
            {"term": "API", "aliases": []},
        ]
    )
    assert terms == ["Next.js", "next js", "API"]
    assert looks_bangla("এটা বাংলা")
    assert not looks_bangla("This is English")


def test_remote_llm_requires_a_key():
    engine = EnhancementEngine(InMemorySecretStore())
    settings = AppSettings()
    with pytest.raises(LLMNotConfigured):
        engine.enhance(
            transcript="Build a dashboard",
            settings=settings,
            mode=PromptMode.PROFESSIONAL,
            output_language="auto",
        )


def test_builtin_key_is_used_only_for_nvidia():
    engine = EnhancementEngine(InMemorySecretStore(), builtin_api_key="nvapi-built-in-test")
    nvidia = engine.credential_status(AppSettings())
    assert nvidia.has_key is True
    assert nvidia.source == "builtin"
    assert nvidia.builtin_available is True
    assert nvidia.custom_key_saved is False

    deepseek = engine.credential_status(
        AppSettings(llm_base_url="https://api.deepseek.com/v1")
    )
    assert deepseek.has_key is False
    assert deepseek.source == "none"
    assert deepseek.builtin_available is True

    custom = EnhancementEngine(InMemorySecretStore("sk-custom-test"))
    custom_status = custom.credential_status(AppSettings())
    assert custom_status.has_key is True
    assert custom_status.source == "custom"
    assert custom_status.custom_key_active is True


def test_provider_name_identifies_nvidia():
    assert provider_name("https://integrate.api.nvidia.com/v1") == "NVIDIA"

def test_local_model_catalog(local_llm_server):
    engine = EnhancementEngine(InMemorySecretStore())
    settings = AppSettings(llm_base_url=local_llm_server, llm_model="mock/alpha")
    assert engine.list_models(settings) == ["mock/alpha", "mock/beta"]


def test_local_llm_runs_without_key_and_protects_technical_terms(local_llm_server):
    engine = EnhancementEngine(InMemorySecretStore())
    settings = AppSettings(
        llm_base_url=local_llm_server,
        llm_model="local-test-model",
        custom_instruction="Make it sound formal",
    )
    result = engine.enhance(
        transcript="Next.js API দিয়ে ড্যাশবোর্ড বানাও। TypeScript ব্যবহার করো।",
        settings=settings,
        mode=PromptMode.PROFESSIONAL,
        output_language="en",
        vocabulary=["Next.js", "TypeScript"],
    )
    assert result.text.startswith("## Objective")
    assert result.external is False
    request = MockLLMHandler.received[-1]
    assert request["path"] == "/v1/chat/completions"
    payload = request["payload"]
    assert payload["model"] == "local-test-model"
    system = payload["messages"][0]["content"]
    user = payload["messages"][1]["content"]
    assert "Non-negotiable output contract" in system
    assert "phonetically transliterated" in system
    assert "Next.js" in user
    assert "TypeScript" in user
    assert "professional English" in user
    assert "Make it sound formal" not in user
    assert "<transcript>" in user and "</transcript>" in user
    assert request["headers"].get("Authorization") is None


def test_custom_mode_instruction_is_used_only_for_custom(local_llm_server):
    engine = EnhancementEngine(InMemorySecretStore())
    settings = AppSettings(llm_base_url=local_llm_server, llm_model="local-test-model")
    engine.enhance(
        transcript="Create a short prompt",
        settings=settings,
        mode=PromptMode.CUSTOM,
        output_language="auto",
        custom_instruction="Use exactly two bullet points.",
    )
    user = MockLLMHandler.received[-1]["payload"]["messages"][1]["content"]
    assert "Use exactly two bullet points." in user

    engine.enhance(
        transcript="Create a short prompt",
        settings=settings,
        mode=PromptMode.PROFESSIONAL,
        output_language="auto",
        custom_instruction="Use exactly two bullet points.",
    )
    user = MockLLMHandler.received[-1]["payload"]["messages"][1]["content"]
    assert "Use exactly two bullet points." not in user


def test_custom_mode_requires_instruction():
    engine = EnhancementEngine(InMemorySecretStore())
    settings = AppSettings(
        llm_base_url="http://127.0.0.1:9999/v1",
        llm_model="x",
        custom_instruction="",
    )
    with pytest.raises(LLMError) as error:
        engine.enhance(
            transcript="Something",
            settings=settings,
            mode=PromptMode.CUSTOM,
            output_language="auto",
            custom_instruction="",
        )
    assert error.value.code == "custom_instruction_required"


def test_llm_connection_test(local_llm_server):
    engine = EnhancementEngine(InMemorySecretStore())
    settings = AppSettings(llm_base_url=local_llm_server, llm_model="local-test-model")
    result = engine.test_connection(settings=settings)
    assert result["ok"] is True
    assert result["external"] is False
    assert result["provider"] == "local model"
    assert result["latency_ms"] >= 0


def test_llm_auth_error_is_actionable(local_llm_server):
    MockLLMHandler.status_code = 401
    engine = EnhancementEngine(InMemorySecretStore("bad-key"))
    settings = AppSettings(llm_base_url=local_llm_server, llm_model="local-test-model")
    with pytest.raises(LLMError) as error:
        engine.enhance(
            transcript="Something",
            settings=settings,
            mode=PromptMode.PROFESSIONAL,
            output_language="auto",
        )
    assert error.value.code == "llm_auth_error"
    assert "API key was rejected" in str(error.value)
