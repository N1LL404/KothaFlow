"""Manual/live NVIDIA integration check.

Uses a custom key from Windows Credential Manager when present, otherwise the
built-in key supplied through KOTHAFLOW_BUILTIN_LLM_KEY. Key material is never
written here.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from kothaflow_backend.builtin import builtin_llm_key  # noqa: E402
from kothaflow_backend.config import AppSettings, PromptMode  # noqa: E402
from kothaflow_backend.llm import EnhancementEngine  # noqa: E402
from kothaflow_backend.security import KeyringSecretStore  # noqa: E402


def main() -> None:
    engine = EnhancementEngine(KeyringSecretStore(), builtin_api_key=builtin_llm_key())
    settings = AppSettings()
    status = engine.credential_status(settings)
    if not status.has_key:
        raise SystemExit(
            "No NVIDIA credential is available. Save a custom key in KothaFlow or "
            "set KOTHAFLOW_BUILTIN_LLM_KEY."
        )
    print("CREDENTIAL", {"provider": "NVIDIA", "source": status.source})

    transcript = (
        "নেক্সট জিজ এবং টাইপ স্ক্রিপ্ট দিয়ে একটা ড্যাশবোর্ড বানাতে চাই। "
        "এতে ইউজার লগইন থাকবে এবং একটা রেস্ট অ্যাপি থেকে ডেটা আসবে।"
    )

    connection = engine.test_connection(settings=settings)
    print(
        "CONNECTION",
        {
            "provider": connection["provider"],
            "model": connection["model"],
            "latency_ms": connection["latency_ms"],
        },
    )
    result = engine.enhance(
        transcript=transcript,
        settings=settings,
        mode=PromptMode.PROFESSIONAL,
        output_language="auto",
    )
    print("=== ENHANCED PROMPT ===")
    print(result.text)


if __name__ == "__main__":
    main()
