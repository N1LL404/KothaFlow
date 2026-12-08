from __future__ import annotations

from conftest import AUTH
from kothaflow_backend.config import AppSettings


def test_health_is_public_and_data_routes_require_token(client):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    unauthorized = client.get("/api/bootstrap")
    assert unauthorized.status_code == 401
    assert unauthorized.json()["detail"]["code"] == "unauthorized"

    wrong = client.get("/api/bootstrap", headers={"Authorization": "Bearer wrong"})
    assert wrong.status_code == 401

    bootstrap = client.get("/api/bootstrap", headers=AUTH)
    assert bootstrap.status_code == 200
    payload = bootstrap.json()
    assert payload["settings"]["prompt_mode"] == "professional"
    assert len(payload["prompt_modes"]) == 8
    assert payload["shortcuts"]["record"] == "Ctrl+Shift+Space"
    assert "system_prompt" in payload["settings"]
    assert payload["model_status"]["bangla"]["repo"].startswith("SayedShaun/")


def test_settings_round_trip_and_secret_never_returned(client, ctx):
    response = client.put(
        "/api/settings",
        headers=AUTH,
        json={
            "recording_mode": "hold",
            "silence_duration_ms": 3100,
            "llm_model": "deepseek-chat",
            "api_key": "sk-super-secret-test-key",
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["recording_mode"] == "hold"
    assert payload["silence_duration_ms"] == 3100
    assert payload["has_api_key"] is True
    assert "sk-super-secret-test-key" not in response.text
    assert ctx.secrets.get_key() == "sk-super-secret-test-key"

    stored = client.get("/api/settings", headers=AUTH).json()
    assert "sk-super-secret-test-key" not in str(stored)
    assert stored["has_api_key"] is True

    cleared = client.put(
        "/api/settings",
        headers=AUTH,
        json={"clear_api_key": True},
    )
    assert cleared.status_code == 200
    assert cleared.json()["has_api_key"] is False
    assert ctx.secrets.get_key() is None


def test_settings_validation(client):
    invalid_mode = client.put(
        "/api/settings", headers=AUTH, json={"recording_mode": "sometimes"}
    )
    assert invalid_mode.status_code == 422

    invalid_url = client.put(
        "/api/settings",
        headers=AUTH,
        json={"llm_base_url": "file:///c:/secrets.txt"},
    )
    assert invalid_url.status_code == 422

    invalid_timeout = client.put(
        "/api/settings", headers=AUTH, json={"llm_timeout_seconds": 2}
    )
    assert invalid_timeout.status_code == 422

    empty_models = client.put(
        "/api/settings", headers=AUTH, json={"bn_model": "   "}
    )
    assert empty_models.status_code == 422


def test_dictionary_crud_and_search(client):
    created = client.post(
        "/api/dictionary",
        headers=AUTH,
        json={
            "term": "Next.js",
            "aliases": ["next js", "nextjs", "next js"],
            "category": "Technical",
        },
    )
    assert created.status_code == 201, created.text
    entry = created.json()
    assert entry["aliases"] == ["next js", "nextjs"]

    duplicate = client.post(
        "/api/dictionary",
        headers=AUTH,
        json={"term": "next.js", "aliases": [], "category": "Other"},
    )
    assert duplicate.status_code == 409

    listing = client.get("/api/dictionary?q=next", headers=AUTH).json()
    assert listing["count"] == 1

    updated = client.patch(
        f"/api/dictionary/{entry['id']}",
        headers=AUTH,
        json={"term": "Next.js", "aliases": ["next js"], "category": "Product"},
    )
    assert updated.status_code == 200
    assert updated.json()["category"] == "Product"

    deleted = client.delete(f"/api/dictionary/{entry['id']}", headers=AUTH)
    assert deleted.status_code == 204
    assert client.get("/api/dictionary", headers=AUTH).json()["count"] == 0

    missing = client.delete(f"/api/dictionary/{entry['id']}", headers=AUTH)
    assert missing.status_code == 404


def test_empty_history_and_data_summary(client):
    listing = client.get("/api/history", headers=AUTH)
    assert listing.status_code == 200
    assert listing.json()["history"] == []

    summary = client.get("/api/data/summary", headers=AUTH)
    assert summary.status_code == 200
    assert summary.json()["history_count"] == 0
    assert summary.json()["dictionary_count"] == 0


def test_builtin_credential_state_and_provider_model_catalog(client, ctx):
    ctx.llm.builtin_api_key = "nvapi-builtin-api-test"
    ctx.db.save_settings(AppSettings())

    public_settings = client.get("/api/settings", headers=AUTH).json()
    assert public_settings["has_api_key"] is True
    assert public_settings["api_key_source"] == "builtin"
    assert public_settings["builtin_key_available"] is True
    assert public_settings["custom_key_saved"] is False
    assert "nvapi-builtin-api-test" not in str(public_settings)

    ctx.llm.list_models = lambda settings: [
        "nvidia/nemotron-3.5-bolt-e4b",
        "provider/unknown-model",
    ]
    catalog = client.get("/api/settings/llm/models", headers=AUTH)
    assert catalog.status_code == 200, catalog.text
    payload = catalog.json()
    assert payload["count"] == 2
    assert payload["provider"] == "NVIDIA"
    assert payload["key_source"] == "builtin"
    assert payload["models"][0]["recommended"] is True
    assert payload["models"][1]["recommended"] is False

    custom = client.put(
        "/api/settings",
        headers=AUTH,
        json={"api_key": "nvapi-custom-override-test"},
    )
    assert custom.status_code == 200
    assert custom.json()["api_key_source"] == "custom"
    assert custom.json()["custom_key_saved"] is True

    cleared = client.put(
        "/api/settings",
        headers=AUTH,
        json={"clear_api_key": True},
    )
    assert cleared.status_code == 200
    assert cleared.json()["api_key_source"] == "builtin"
    assert cleared.json()["custom_key_saved"] is False


def test_provider_model_catalog_requires_usable_credentials(client):
    response = client.get("/api/settings/llm/models", headers=AUTH)
    assert response.status_code == 400
    assert response.json()["detail"]["code"] == "llm_not_configured"


def test_rejects_non_wav_upload(client):
    response = client.post(
        "/api/jobs/transcribe",
        headers=AUTH,
        files={"audio": ("not-audio.wav", b"hello world" * 100, "audio/wav")},
        data={
            "mode": "professional",
            "output_language": "auto",
            "language_mode": "bn",
            "custom_instruction": "",
        },
    )
    assert response.status_code == 415
