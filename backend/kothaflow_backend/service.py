"""Application services connecting ASR, prompt enhancement and local history."""

from __future__ import annotations

import logging
import shutil
import threading
import uuid
from pathlib import Path
from typing import Any

from .asr import ASREngine
from .config import (
    AppSettings,
    PromptMode,
    effective_output_language,
    select_model_for_language,
)
from .database import Database
from .jobs import JobRecord
from .llm import EnhancementEngine, LLMError, is_local_endpoint, provider_name
from .security import Secrets
from .text_utils import apply_dictionary_correction, build_vocabulary_terms

logger = logging.getLogger(__name__)


class ProcessingService:
    def __init__(
        self,
        db: Database,
        asr: ASREngine,
        llm: EnhancementEngine,
        secrets: Secrets,
    ) -> None:
        self.db = db
        self.asr = asr
        self.llm = llm
        self.secrets = secrets

    # ------------------------------------------------------------------
    # Job handlers
    # ------------------------------------------------------------------
    def process_transcription(
        self,
        job: JobRecord,
        cancel_event: threading.Event,
        *,
        audio_path: Path,
        mode: PromptMode,
        output_language: str,
        language_mode: str,
        custom_instruction: str,
        duration_ms: int | None,
    ) -> None:
        settings = self.db.load_settings()
        dictionary = self.db.list_dictionary() if settings.dictionary_enabled else []
        vocabulary = build_vocabulary_terms(dictionary)
        job.update(
            mode=mode.value,
            output_language=output_language,
            language_mode=language_mode,
            duration_ms=duration_ms,
            stage="preparing",
            progress=2,
            message="Preparing the recording",
        )

        if cancel_event.is_set():
            return

        selected_model = select_model_for_language(settings, language_mode)  # type: ignore[arg-type]

        def update_status(status: str) -> None:
            if status == "loading_model":
                cached = self.asr.model_status(selected_model).get("cached", False)
                note = (
                    "Loading the speech model"
                    if cached
                    else "Downloading the speech model for first use. This stays on your device."
                )
                job.update(
                    stage="loading_model",
                    progress=None,
                    message=note,
                )
            elif status == "transcribing":
                job.update(stage="transcribing", progress=8, message="Listening to your recording")

        def update_progress(ratio: float, partial: str) -> None:
            progress = int(8 + max(0.0, min(1.0, ratio)) * 62)
            job.update(
                stage="transcribing",
                progress=progress,
                transcript=partial,
                message=f"Transcribing speech · {progress}%",
            )

        result = self.asr.transcribe(
            audio_path=audio_path,
            settings=settings,
            language_mode=language_mode,  # type: ignore[arg-type]
            on_progress=update_progress,
            on_status=update_status,
            cancel_event=cancel_event,
        )
        if cancel_event.is_set():
            return

        transcript = apply_dictionary_correction(result.text, dictionary) if dictionary else result.text
        transcript = " ".join(transcript.split()).strip()
        job.update(
            transcript=transcript,
            stage="correcting",
            progress=74,
            message="Repairing punctuation and terminology",
            duration_ms=duration_ms,
        )

        if mode == PromptMode.RAW:
            self._finish_transcription(
                job,
                settings=settings,
                mode=mode,
                transcript=transcript,
                enhanced_prompt=transcript,
                output_language=output_language,
                language_mode=language_mode,
                duration_ms=duration_ms,
                asr_model=result.model,
                enhancement_model=None,
                external_service=None,
            )
            return

        provider = provider_name(settings.llm_base_url)
        external = not is_local_endpoint(settings.llm_base_url)
        job.update(
            stage="enhancing",
            progress=None,
            message=(
                f"Structuring with {provider}. Transcript is sent to the configured API."
                if external
                else f"Structuring with {provider}"
            ),
            external_service=provider if external else None,
        )
        try:
            enhanced = self.llm.enhance(
                transcript=transcript,
                settings=settings,
                mode=mode,
                output_language=output_language,
                custom_instruction=custom_instruction,
                vocabulary=vocabulary,
            )
        except LLMError as error:
            if cancel_event.is_set():
                return
            history_id = self._save_history(
                history_id=str(uuid.uuid4()),
                settings=settings,
                job=job,
                mode=mode,
                transcript=transcript,
                enhanced_prompt=None,
                output_language=output_language,
                language_mode=language_mode,
                duration_ms=duration_ms,
                asr_model=result.model,
                enhancement_model=None,
                error_code=error.code,
            )
            job.update(
                status="partial",
                stage="partial",
                progress=None,
                transcript=transcript,
                history_id=history_id,
                message="Transcription is ready, but prompt enhancement needs attention.",
                error_code=error.code,
                error_message=str(error),
                external_service=provider if external else None,
            )
            return

        if cancel_event.is_set():
            return

        self._finish_transcription(
            job,
            settings=settings,
            mode=mode,
            transcript=transcript,
            enhanced_prompt=enhanced.text,
            output_language=effective_output_language(mode, output_language),  # type: ignore[arg-type]
            language_mode=language_mode,
            duration_ms=duration_ms,
            asr_model=result.model,
            enhancement_model=enhanced.model,
            external_service=provider if enhanced.external else None,
        )

    def process_enhancement(
        self,
        job: JobRecord,
        cancel_event: threading.Event,
        *,
        transcript: str,
        mode: PromptMode,
        output_language: str,
        custom_instruction: str,
        history_id: str | None,
    ) -> None:
        settings = self.db.load_settings()
        dictionary = self.db.list_dictionary() if settings.dictionary_enabled else []
        vocabulary = build_vocabulary_terms(dictionary)
        corrected = apply_dictionary_correction(transcript, dictionary) if dictionary else transcript
        corrected = " ".join(corrected.split()).strip()
        if not corrected:
            raise ValueError("There is no transcript to enhance.")
        job.update(
            transcript=corrected,
            mode=mode.value,
            output_language=output_language,
            stage="enhancing",
            progress=None,
            message="Preparing the enhanced prompt",
        )
        if cancel_event.is_set():
            return

        if mode == PromptMode.RAW:
            prompt = corrected
            enhancement_model = None
            external_service = None
        else:
            provider = provider_name(settings.llm_base_url)
            external = not is_local_endpoint(settings.llm_base_url)
            job.update(
                stage="enhancing",
                message=(
                    f"Structuring with {provider}. Transcript is sent to the configured API."
                    if external
                    else f"Structuring with {provider}"
                ),
                external_service=provider if external else None,
            )
            enhanced = self.llm.enhance(
                transcript=corrected,
                settings=settings,
                mode=mode,
                output_language=output_language,
                custom_instruction=custom_instruction,
                vocabulary=vocabulary,
            )
            prompt = enhanced.text
            enhancement_model = enhanced.model
            external_service = provider if enhanced.external else None
            if cancel_event.is_set():
                return

        job.update(
            stage="saving",
            progress=98,
            message="Saving to local history",
        )
        if history_id and self.db.get_history(history_id):
            record = self.db.update_history(
                history_id,
                raw_transcript=corrected,
                enhanced_prompt=prompt,
                mode=mode,
                output_language=effective_output_language(mode, output_language),  # type: ignore[arg-type]
                clear_error=True,
                enhancement_model=enhancement_model,
            )
            resolved_id = record["id"] if record else history_id
        else:
            resolved_id = str(uuid.uuid4())
            record = self.db.create_history(
                history_id=resolved_id,
                raw_transcript=corrected,
                enhanced_prompt=prompt,
                mode=mode,
                output_language=effective_output_language(mode, output_language),  # type: ignore[arg-type]
                language_mode=settings.language_mode,
                duration_ms=None,
                audio_relpath=None,
                asr_model=None,
                enhancement_model=enhancement_model,
            )
            resolved_id = record["id"]

        job.finish(
            transcript=corrected,
            enhanced_prompt=prompt,
            history_id=resolved_id,
            message="Prompt ready",
            mode=mode.value,
            external_service=external_service,
        )

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    def _finish_transcription(
        self,
        job: JobRecord,
        *,
        settings: AppSettings,
        mode: PromptMode,
        transcript: str,
        enhanced_prompt: str,
        output_language: str,
        language_mode: str,
        duration_ms: int | None,
        asr_model: str,
        enhancement_model: str | None,
        external_service: str | None,
    ) -> None:
        job.update(
            stage="saving",
            progress=98,
            message="Saving to local history",
        )
        history_id = str(uuid.uuid4())
        try:
            history_id = self._save_history(
                history_id=history_id,
                settings=settings,
                job=job,
                mode=mode,
                transcript=transcript,
                enhanced_prompt=enhanced_prompt,
                output_language=effective_output_language(mode, output_language),  # type: ignore[arg-type]
                language_mode=language_mode,
                duration_ms=duration_ms,
                asr_model=asr_model,
                enhancement_model=enhancement_model,
                error_code=None,
            )
        except Exception:
            logger.exception("Could not save history")
            job.update(
                status="error",
                stage="failed",
                progress=None,
                message="The prompt was created but could not be saved to local history.",
                transcript=transcript,
                enhanced_prompt=enhanced_prompt,
                error_code="history_save_failed",
                error_message="The prompt was created but could not be saved to local history.",
            )
            return

        job.finish(
            transcript=transcript,
            enhanced_prompt=enhanced_prompt,
            history_id=history_id,
            message="Prompt ready",
            external_service=external_service,
        )

    def _save_history(
        self,
        *,
        history_id: str,
        settings: AppSettings,
        job: JobRecord,
        mode: PromptMode,
        transcript: str,
        enhanced_prompt: str | None,
        output_language: str,
        language_mode: str,
        duration_ms: int | None,
        asr_model: str,
        enhancement_model: str | None,
        error_code: str | None,
    ) -> str:
        audio_relpath: str | None = None
        audio_destination: Path | None = None
        if settings.save_audio and job.temp_path and job.temp_path.exists():
            audio_destination = self.db.audio_dir / f"{history_id}.wav"
            shutil.copyfile(job.temp_path, audio_destination)
            audio_relpath = f"audio/{history_id}.wav"
        try:
            self.db.create_history(
                history_id=history_id,
                raw_transcript=transcript,
                enhanced_prompt=enhanced_prompt,
                mode=mode,
                output_language=output_language,
                language_mode=language_mode,
                duration_ms=duration_ms,
                audio_relpath=audio_relpath,
                asr_model=asr_model,
                enhancement_model=enhancement_model,
                error_code=error_code,
            )
        except Exception:
            if audio_destination and audio_destination.exists():
                audio_destination.unlink(missing_ok=True)
            raise
        return history_id

    def delete_history(self, history_id: str) -> bool:
        removed, relpath = self.db.delete_history(history_id)
        if removed and relpath:
            self._delete_audio_relpath(relpath)
        return removed

    def clear_history(self) -> int:
        entry_count = self.db.data_summary()["history_count"]
        relpaths = self.db.clear_history()
        for relpath in relpaths:
            self._delete_audio_relpath(relpath)
        return entry_count

    def _delete_audio_relpath(self, relpath: str) -> None:
        try:
            candidate = (self.db.data_dir / relpath).resolve()
            audio_root = self.db.audio_dir.resolve()
            if audio_root in candidate.parents and candidate.is_file():
                candidate.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not delete audio history file", exc_info=True)

    def settings_public(self, settings: AppSettings) -> dict[str, Any]:
        payload = settings.model_dump(mode="json")
        external = not is_local_endpoint(settings.llm_base_url)
        status = None
        try:
            status = self.llm.credential_status(settings)
        except Exception:
            logger.warning("Could not determine LLM credential state", exc_info=True)
        has_key = bool(status.has_key) if status else False
        payload.update(
            {
                "has_api_key": has_key,
                "api_key_source": status.source if status else "none",
                "builtin_key_available": bool(status.builtin_available) if status else False,
                "custom_key_saved": bool(status.custom_key_saved) if status else False,
                "custom_key_active": bool(status.custom_key_active) if status else False,
                "secure_storage_available": self.secrets.available,
                "llm_provider": provider_name(settings.llm_base_url),
                "llm_external": external,
                "llm_ready": (not external) or has_key,
            }
        )
        return payload

    def cleanup_stale_temp_files(self) -> None:
        for path in self.db.temp_dir.glob("*.wav"):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                logger.warning("Could not remove a stale temp file", exc_info=True)
