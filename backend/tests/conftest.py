from __future__ import annotations

import io
import math
import struct
import time
import wave
from pathlib import Path
from typing import Callable

import pytest
from fastapi.testclient import TestClient

from kothaflow_backend.asr import ASRResult
from kothaflow_backend.llm import EnhancementResult
from kothaflow_backend.main import create_app
from kothaflow_backend.security import InMemorySecretStore

TOKEN = "test-session-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture()
def app(tmp_path: Path):
    backend = create_app(
        token=TOKEN,
        data_dir=tmp_path / "data",
        secret_store=InMemorySecretStore(),
    )
    # Tests use an in-memory secret store and must never reach the network via
    # a developer's built-in credential. Individual tests opt in when needed.
    backend.state.ctx.llm.builtin_api_key = None
    return backend


@pytest.fixture()
def client(app):
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def ctx(app):
    return app.state.ctx


def wav_bytes(duration_seconds: float = 1.0, sample_rate: int = 16_000) -> bytes:
    frames = int(duration_seconds * sample_rate)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        payload = bytearray()
        for index in range(frames):
            value = int(1400 * math.sin(2 * math.pi * 220 * index / sample_rate))
            payload.extend(struct.pack("<h", value))
        wav.writeframes(bytes(payload))
    return buffer.getvalue()


def wait_for_job(
    client: TestClient,
    job_id: str,
    *,
    timeout: float = 8.0,
    predicate: Callable[[dict], bool] | None = None,
) -> dict:
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        response = client.get(f"/api/jobs/{job_id}", headers=AUTH)
        assert response.status_code == 200, response.text
        last = response.json()
        terminal = last["status"] in {"completed", "partial", "error", "cancelled"}
        if terminal and (predicate is None or predicate(last)):
            return last
        time.sleep(0.04)
    raise AssertionError(f"Job did not settle. Last state: {last}")


def install_fake_asr(ctx, transcript: str = "আমি Next.js দিয়ে একটা app বানাতে চাই।"):
    def fake_transcribe(**kwargs):
        on_status = kwargs.get("on_status")
        on_progress = kwargs.get("on_progress")
        if on_status:
            on_status("transcribing")
        if on_progress:
            on_progress(0.6, transcript[: max(1, len(transcript) // 2)])
            on_progress(1.0, transcript)
        return ASRResult(
            text=transcript,
            model="fake/bengali-ct2",
            language="bn",
            duration_seconds=1.0,
        )

    ctx.asr.transcribe = fake_transcribe
    return fake_transcribe


def install_fake_llm(ctx, result_text: str = "## Objective\nBuild a Next.js app."):
    calls: list[dict] = []

    def fake_enhance(**kwargs):
        calls.append(kwargs)
        return EnhancementResult(
            text=result_text,
            model=kwargs["settings"].llm_model,
            external=True,
        )

    ctx.llm.enhance = fake_enhance
    return calls


def submit_transcription(
    client: TestClient,
    *,
    mode: str = "professional",
    output_language: str = "auto",
    language_mode: str = "bn",
    custom_instruction: str = "",
):
    return client.post(
        "/api/jobs/transcribe",
        headers=AUTH,
        files={"audio": ("recording.wav", wav_bytes(), "audio/wav")},
        data={
            "mode": mode,
            "output_language": output_language,
            "language_mode": language_mode,
            "custom_instruction": custom_instruction,
        },
    )
