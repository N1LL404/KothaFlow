from __future__ import annotations

from pathlib import Path

from conftest import wav_bytes
from kothaflow_backend.asr import clean_whisper_text


def test_faster_whisper_can_decode_generated_wav(tmp_path: Path):
    """Regression guard for PyAV 19 removing faster-whisper 1.2.1's metadata_errors kwarg."""
    from faster_whisper.audio import decode_audio

    path = tmp_path / "decode.wav"
    path.write_bytes(wav_bytes(duration_seconds=0.6))

    audio = decode_audio(str(path), sampling_rate=16_000)
    assert len(audio) >= 8_000
    assert audio.dtype.kind == "f"


def test_whisper_leading_mark_artifact_is_removed():
    assert clean_whisper_text("ি নেক্সট জিজ ব্যবহার করি") == "নেক্সট জিজ ব্যবহার করি"
    # Marks inside words are untouched.
    assert clean_whisper_text("বাংলাদেশি ভাষা") == "বাংলাদেশি ভাষা"
