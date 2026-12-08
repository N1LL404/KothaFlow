"""Local Faster-Whisper ASR with Silero VAD and dictionary priming."""

from __future__ import annotations

import logging
import os
import re
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .config import AppSettings, LanguageMode, select_model_for_language

logger = logging.getLogger(__name__)


class ASRError(RuntimeError):
    def __init__(self, message: str, code: str = "asr_error") -> None:
        super().__init__(message)
        self.code = code


class NoSpeechError(ASRError):
    def __init__(self) -> None:
        super().__init__("No clear speech was found in this recording.", "no_speech")


class TranscribeCancelled(ASRError):
    def __init__(self) -> None:
        super().__init__("Transcription cancelled.", "cancelled")


@dataclass
class ASRResult:
    text: str
    model: str
    language: str | None
    duration_seconds: float


ProgressCallback = Callable[[float, str], None]
StatusCallback = Callable[[str], None]


class ASREngine:
    """Keeps the ASR implementation isolated behind a small interface."""

    def __init__(self, models_dir: Path) -> None:
        self.models_dir = models_dir
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self._models: dict[tuple[str, str, str], object] = {}
        self._lock = threading.RLock()

    # ------------------------------------------------------------------
    # Model management
    # ------------------------------------------------------------------
    def _resolve_device(self, settings: AppSettings) -> tuple[str, str]:
        requested = settings.compute_device
        compute_type = settings.compute_type
        if requested in {"auto", "cuda"}:
            try:
                import ctranslate2

                cuda_count = ctranslate2.get_cuda_device_count()
            except Exception:
                cuda_count = 0
            if cuda_count > 0:
                if compute_type == "int8":
                    compute_type = "int8_float16"
                return "cuda", compute_type
            if requested == "cuda":
                raise ASRError(
                    "CUDA was selected, but CTranslate2 could not find a CUDA device. "
                    "Choose CPU in Settings or install the CUDA runtime.",
                    "cuda_unavailable",
                )
        if compute_type in {"float16", "int8_float16"}:
            raise ASRError(
                "This compute type needs a CUDA device. Choose int8 or float32 for CPU.",
                "invalid_compute_type",
            )
        return "cpu", compute_type

    def _load_model(self, model_id: str, settings: AppSettings, on_status: StatusCallback | None):
        device, compute_type = self._resolve_device(settings)
        key = (model_id, device, compute_type)
        with self._lock:
            existing = self._models.get(key)
            if existing is not None:
                return existing, device, compute_type

            from faster_whisper import WhisperModel

            if on_status:
                on_status("loading_model")
            try:
                model = WhisperModel(
                    model_id,
                    device=device,
                    compute_type=compute_type,
                    cpu_threads=0,
                    num_workers=1,
                    download_root=str(self.models_dir),
                    local_files_only=False,
                )
            except ValueError as error:
                raise ASRError(
                    f"Could not load “{model_id}”. Check the model ID or choose another model "
                    f"in Settings. ({error})",
                    "model_load_failed",
                ) from error
            except Exception as error:
                message = str(error)
                lowered = message.lower()
                if any(token in lowered for token in ("connection", "offline", "download", "resolve")):
                    friendly = (
                        "The speech model could not be downloaded. Check your internet connection "
                        "for the first run, then try again."
                    )
                    code = "model_download_failed"
                elif "cublas" in lowered or "cudnn" in lowered or "cuda" in lowered:
                    friendly = (
                        "The CUDA speech runtime is unavailable. Switch Speech device to CPU "
                        "in Settings, or install the CUDA 12 + cuDNN 9 runtimes."
                    )
                    code = "cuda_runtime_error"
                else:
                    friendly = f"The speech model could not be loaded: {message[:300]}"
                    code = "model_load_failed"
                logger.exception("ASR model load failed")
                raise ASRError(friendly, code) from error

            # Only two models are useful at once: the Bangla and general profiles.
            if len(self._models) >= 2:
                self._models.pop(next(iter(self._models)))
            self._models[key] = model
            if on_status:
                on_status("model_loaded")
            return model, device, compute_type

    def model_status(self, model_id: str) -> dict[str, object]:
        local_path = Path(model_id)
        cached = False
        size_bytes = 0
        if local_path.exists() and local_path.is_dir():
            cached = (local_path / "model.bin").exists()
            if cached:
                try:
                    size_bytes = (local_path / "model.bin").stat().st_size
                except OSError:
                    pass
            return {"repo": model_id, "cached": cached, "size_bytes": size_bytes, "local": True}

        hub_name = "models--" + model_id.replace("/", "--")
        repo_dir = self.models_dir / hub_name
        snapshots_dir = repo_dir / "snapshots"
        if snapshots_dir.exists():
            for snapshot in snapshots_dir.iterdir():
                if (snapshot / "model.bin").exists():
                    cached = True
                    try:
                        size_bytes = sum(
                            file.stat().st_size
                            for file in snapshot.rglob("*")
                            if file.is_file() and not file.name.endswith(".incomplete")
                        )
                    except OSError:
                        size_bytes = 0
                    break
        loaded = any(key[0] == model_id for key in self._models)
        return {
            "repo": model_id,
            "cached": cached,
            "size_bytes": size_bytes,
            "local": False,
            "loaded": loaded,
        }

    def loaded_models(self) -> list[dict[str, str]]:
        return [
            {"repo": model_id, "device": device, "compute_type": compute_type}
            for (model_id, device, compute_type) in self._models
        ]

    def unload_all(self) -> None:
        with self._lock:
            self._models.clear()

    # ------------------------------------------------------------------
    # Transcription
    # ------------------------------------------------------------------
    @staticmethod
    def language_for_mode(language_mode: LanguageMode) -> str | None:
        if language_mode in {"bn", "banglish"}:
            return "bn"
        if language_mode == "en":
            return "en"
        return None

    def transcribe(
        self,
        *,
        audio_path: Path,
        settings: AppSettings,
        language_mode: LanguageMode,
        on_progress: ProgressCallback | None = None,
        on_status: StatusCallback | None = None,
        cancel_event: threading.Event | None = None,
    ) -> ASRResult:
        if not audio_path.exists():
            raise ASRError("The recording file is missing.", "audio_missing")

        model_id = select_model_for_language(settings, language_mode)
        language = self.language_for_mode(language_mode)

        try:
            with self._lock:
                model, _device, _compute_type = self._load_model(model_id, settings, on_status)
        except ASRError:
            raise
        except Exception as error:
            logger.exception("Unexpected ASR preparation failure")
            raise ASRError(
                "The speech engine could not be prepared. Check Settings and try again.",
                "asr_prepare_failed",
            ) from error

        if cancel_event and cancel_event.is_set():
            raise TranscribeCancelled()

        if on_status:
            on_status("transcribing")
        try:
            transcribe_kwargs = dict(
                language=language,
                task="transcribe",
                beam_size=settings.beam_size,
                best_of=settings.beam_size,
                patience=1.0,
                temperature=[0.0, 0.2, 0.4],
                condition_on_previous_text=False,
                prompt_reset_on_temperature=0.5,
                without_timestamps=False,
                word_timestamps=False,
                vad_filter=True,
                vad_parameters={
                    "threshold": 0.45,
                    "min_speech_duration_ms": 200,
                    "min_silence_duration_ms": 350,
                    "speech_pad_ms": 250,
                },
            )
            segments, info = model.transcribe(str(audio_path), **transcribe_kwargs)
            duration = float(getattr(info, "duration", 0) or 0)
            collected: list[str] = []
            for segment in segments:
                if cancel_event and cancel_event.is_set():
                    raise TranscribeCancelled()
                text = str(segment.text or "").strip()
                if text:
                    collected.append(text)
                partial = clean_whisper_text(" ".join(collected))
                if on_progress:
                    end = float(getattr(segment, "end", 0) or 0)
                    ratio = min(0.99, max(0.01, end / duration)) if duration > 0 else 0.25
                    on_progress(ratio, partial)
            transcript = clean_whisper_text(" ".join(collected))
            if cancel_event and cancel_event.is_set():
                raise TranscribeCancelled()
            if not transcript:
                raise NoSpeechError()
            detected_language = getattr(info, "language", language)
            return ASRResult(
                text=transcript,
                model=model_id,
                language=str(detected_language) if detected_language else language,
                duration_seconds=max(duration, float(getattr(info, "duration_after_vad", 0) or 0)),
            )
        except (ASRError, TranscribeCancelled):
            raise
        except Exception as error:
            logger.exception("ASR transcription failed")
            if cancel_event and cancel_event.is_set():
                raise TranscribeCancelled() from error
            raise ASRError(
                "Speech recognition failed. The model may still be downloading or the audio "
                "may be unsupported. Try again.",
                "transcription_failed",
            ) from error


_LEADING_BENGALI_MARK = re.compile(
    r"^\s*[\u0981-\u0983\u09BC-\u09CD\u09BE-\u09CC\u09D7\u09E2\u09E3]+(?=\s|$)"
)


def clean_whisper_text(text: str) -> str:
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s+([,.!?;:।])", r"\1", text)
    # A dependent vowel sign cannot start a valid Bengali word. This is a
    # recurring Whisper artifact after leading silence, so remove only that
    # impossible leading mark sequence.
    text = _LEADING_BENGALI_MARK.sub("", text, count=1)
    return text.strip()


def device_environment_note() -> str:
    """Diagnostic string for the health endpoint, with no machine paths."""
    return f"pid={os.getpid()} threads={threading.active_count()}"
