from __future__ import annotations

from conftest import (
    AUTH,
    install_fake_asr,
    install_fake_llm,
    submit_transcription,
    wait_for_job,
)
from kothaflow_backend.asr import NoSpeechError
from kothaflow_backend.config import DEFAULT_LLM_MODEL


def test_transcription_job_enhances_and_saves_audio(client, ctx):
    client.put(
        "/api/settings",
        headers=AUTH,
        json={"save_audio": True},
    )
    install_fake_asr(ctx, transcript="আমি next js দিয়ে ড্যাশবোর্ড বানাতে চাই।")
    calls = install_fake_llm(ctx, "## Objective\nBuild a dashboard in Next.js.")

    submitted = submit_transcription(client)
    assert submitted.status_code == 202, submitted.text
    job = submitted.json()
    assert job["status"] in {"queued", "running"}

    finished = wait_for_job(client, job["id"])
    assert finished["status"] == "completed", finished
    assert finished["transcript"].startswith("আমি")
    assert "next js" in finished["transcript"]
    assert finished["enhanced_prompt"].startswith("## Objective")
    assert finished["history_id"]
    assert finished["duration_ms"] == 1000
    assert calls and calls[0]["mode"].value == "professional"

    history = client.get("/api/history", headers=AUTH).json()
    assert history["count"] == 1
    record = history["history"][0]
    assert record["has_audio"] is True
    assert record["mode"] == "professional"
    assert record["enhanced_prompt"].startswith("## Objective")

    audio = client.get(f"/api/history/{record['id']}/audio", headers=AUTH)
    assert audio.status_code == 200
    assert audio.headers["content-type"] == "audio/wav"
    assert audio.content.startswith(b"RIFF")

    search = client.get("/api/history?q=Next.js", headers=AUTH).json()
    assert search["count"] == 1
    assert client.get("/api/history?q=zzzz-nothing", headers=AUTH).json()["count"] == 0


def test_history_edit_and_delete_removes_audio(client, ctx):
    client.put("/api/settings", headers=AUTH, json={"save_audio": True})
    install_fake_asr(ctx, transcript="একটা note")
    install_fake_llm(ctx, "Original prompt")
    job = submit_transcription(client).json()
    finished = wait_for_job(client, job["id"])
    record_id = finished["history_id"]
    audio_path = ctx.db.audio_dir / f"{record_id}.wav"
    assert audio_path.exists()

    updated = client.patch(
        f"/api/history/{record_id}",
        headers=AUTH,
        json={
            "raw_transcript": "সম্পাদিত transcript",
            "enhanced_prompt": "Edited prompt",
            "mode": "clean",
            "output_language": "bn",
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["raw_transcript"] == "সম্পাদিত transcript"
    assert updated.json()["enhanced_prompt"] == "Edited prompt"
    assert updated.json()["error_code"] is None

    deleted = client.delete(f"/api/history/{record_id}", headers=AUTH)
    assert deleted.status_code == 204
    assert not audio_path.exists()
    assert client.get(f"/api/history/{record_id}", headers=AUTH).status_code == 404


def test_partial_job_without_llm_keeps_transcript(client, ctx):
    install_fake_asr(ctx, transcript="API key ছাড়া ট্রান্সক্রিপ্ট থাকবে")
    job = submit_transcription(client).json()
    finished = wait_for_job(client, job["id"])
    assert finished["status"] == "partial"
    assert finished["error_code"] == "llm_not_configured"
    assert finished["transcript"] == "API key ছাড়া ট্রান্সক্রিপ্ট থাকবে"
    assert finished["enhanced_prompt"] is None
    assert finished["history_id"]

    saved = client.get(f"/api/history/{finished['history_id']}", headers=AUTH)
    assert saved.status_code == 200
    assert saved.json()["enhanced_prompt"] is None
    assert saved.json()["error_code"] == "llm_not_configured"


def test_raw_mode_does_not_call_llm(client, ctx):
    install_fake_asr(ctx, transcript="Next.js API বানাও")
    calls = install_fake_llm(ctx, "should not be used")
    job = submit_transcription(client, mode="raw").json()
    finished = wait_for_job(client, job["id"])
    assert finished["status"] == "completed"
    assert finished["enhanced_prompt"] == finished["transcript"]
    assert calls == []
    assert finished["external_service"] is None


def test_no_speech_produces_error_without_history(client, ctx):
    def no_speech(**kwargs):
        raise NoSpeechError()

    ctx.asr.transcribe = no_speech
    job = submit_transcription(client).json()
    finished = wait_for_job(client, job["id"])
    assert finished["status"] == "error"
    assert finished["error_code"] == "no_speech"
    assert client.get("/api/history", headers=AUTH).json()["count"] == 0


def test_enhancement_job_updates_existing_history(client, ctx):
    install_fake_asr(ctx, transcript="পুরনো কথা")
    install_fake_llm(ctx, "Old prompt")
    transcription = submit_transcription(client).json()
    finished = wait_for_job(client, transcription["id"])
    record_id = finished["history_id"]

    install_fake_llm(ctx, "New prompt from regeneration")
    response = client.post(
        "/api/jobs/enhance",
        headers=AUTH,
        json={
            "transcript": "পরিবর্তিত কথা",
            "mode": "developer",
            "output_language": "en",
            "custom_instruction": "",
            "history_id": record_id,
        },
    )
    assert response.status_code == 202, response.text
    enhanced = wait_for_job(client, response.json()["id"])
    assert enhanced["status"] == "completed"
    assert enhanced["history_id"] == record_id
    assert enhanced["enhanced_prompt"] == "New prompt from regeneration"
    assert enhanced["mode"] == "developer"

    record = client.get(f"/api/history/{record_id}", headers=AUTH).json()
    assert record["raw_transcript"] == "পরিবর্তিত কথা"
    assert record["enhanced_prompt"] == "New prompt from regeneration"
    assert record["enhancement_model"] == DEFAULT_LLM_MODEL


def test_clear_history_returns_entry_count_and_removes_audio(client, ctx):
    client.put("/api/settings", headers=AUTH, json={"save_audio": True})
    install_fake_asr(ctx, transcript="প্রথম")
    install_fake_llm(ctx, "First")
    first = wait_for_job(client, submit_transcription(client).json()["id"])
    install_fake_asr(ctx, transcript="দ্বিতীয়")
    second = wait_for_job(client, submit_transcription(client).json()["id"])
    assert first["history_id"] and second["history_id"]

    summary = client.get("/api/data/summary", headers=AUTH).json()
    assert summary["history_count"] == 2
    removed = client.delete("/api/history", headers=AUTH)
    assert removed.status_code == 200
    assert removed.json()["removed"] == 2
    assert client.get("/api/history", headers=AUTH).json()["count"] == 0
    assert not list(ctx.db.audio_dir.glob("*.wav"))


def test_dictionary_aliases_are_applied_conservatively(client, ctx):
    client.post(
        "/api/dictionary",
        headers=AUTH,
        json={"term": "TypeScript", "aliases": ["type script"], "category": "Technical"},
    )
    install_fake_asr(ctx, transcript="ami type script ar type scripts use kori")
    calls = install_fake_llm(ctx, "A TypeScript prompt")
    submitted = submit_transcription(client)
    assert submitted.status_code == 202
    finished = wait_for_job(client, submitted.json()["id"])
    assert "TypeScript" in finished["transcript"]
    # A plural form is not an explicitly saved alias and must remain untouched.
    assert "type scripts" in finished["transcript"]
    assert calls and "TypeScript" in calls[0]["vocabulary"]
