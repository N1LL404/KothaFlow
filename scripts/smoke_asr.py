"""Developer smoke test for a real local Faster-Whisper + Silero VAD run."""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from kothaflow_backend.asr import ASREngine  # noqa: E402
from kothaflow_backend.config import AppSettings  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio", type=Path)
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path(os.environ.get("LOCALAPPDATA", Path.home())) / "KothaFlow Dev" / "backend",
    )
    parser.add_argument("--model", default=None)
    parser.add_argument("--language-mode", default="bn")
    parser.add_argument("--beam", type=int, default=5)
    args = parser.parse_args()

    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    args.data_dir.mkdir(parents=True, exist_ok=True)
    models_dir = args.data_dir / "models"
    engine = ASREngine(models_dir)
    settings = AppSettings(beam_size=args.beam, compute_device="cpu", compute_type="int8")
    if args.model:
        settings.bn_model = args.model

    started = time.perf_counter()
    last_status = ""

    def on_status(status: str) -> None:
        nonlocal last_status
        if status != last_status:
            print(f"[stage] {status}", flush=True)
            last_status = status

    def on_progress(ratio: float, partial: str) -> None:
        print(f"[progress] {ratio * 100:5.1f}%  {partial[:120]}", flush=True)

    result = engine.transcribe(
        audio_path=args.audio,
        settings=settings,
        language_mode=args.language_mode,
        on_progress=on_progress,
        on_status=on_status,
    )
    elapsed = time.perf_counter() - started
    print("\n=== TRANSCRIPT ===")
    print(result.text)
    print("=== META ===")
    print(f"model={result.model}")
    print(f"language={result.language}")
    print(f"audio_duration={result.duration_seconds:.2f}s")
    print(f"wall_time={elapsed:.2f}s")


if __name__ == "__main__":
    main()
