"""In-process, serialized background jobs with truthful progress reporting."""

from __future__ import annotations

import logging
import queue
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .asr import ASRError, TranscribeCancelled
from .llm import LLMError

logger = logging.getLogger(__name__)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass
class JobRecord:
    id: str
    kind: str
    status: str = "queued"
    stage: str = "queued"
    progress: int | None = 0
    message: str = "Waiting for the local engine"
    transcript: str = ""
    enhanced_prompt: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    history_id: str | None = None
    mode: str = "professional"
    output_language: str = "auto"
    language_mode: str = "bn"
    duration_ms: int | None = None
    created_at: str = field(default_factory=_now)
    updated_at: str = field(default_factory=_now)
    external_service: str | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)
    lock: threading.RLock = field(default_factory=threading.RLock, repr=False)
    temp_path: Path | None = field(default=None, repr=False)

    def update(self, **fields: Any) -> None:
        with self.lock:
            for key, value in fields.items():
                if hasattr(self, key) and key not in {"id", "lock", "cancel_event"}:
                    setattr(self, key, value)
            self.updated_at = _now()

    def finish(self, **fields: Any) -> None:
        with self.lock:
            for key, value in fields.items():
                if hasattr(self, key) and key not in {"id", "lock", "cancel_event"}:
                    setattr(self, key, value)
            self.status = "completed"
            self.stage = "completed"
            self.progress = 100
            self.error_code = None
            self.error_message = None
            self.updated_at = _now()

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            return {
                "id": self.id,
                "kind": self.kind,
                "status": self.status,
                "stage": self.stage,
                "progress": self.progress,
                "message": self.message,
                "transcript": self.transcript,
                "enhanced_prompt": self.enhanced_prompt,
                "error_code": self.error_code,
                "error_message": self.error_message,
                "history_id": self.history_id,
                "mode": self.mode,
                "output_language": self.output_language,
                "language_mode": self.language_mode,
                "duration_ms": self.duration_ms,
                "created_at": self.created_at,
                "updated_at": self.updated_at,
                "external_service": self.external_service,
            }


Handler = Callable[[JobRecord, threading.Event], None]


class JobManager:
    def __init__(self) -> None:
        self._jobs: dict[str, JobRecord] = {}
        self._lock = threading.RLock()
        self._queue: queue.Queue[tuple[JobRecord, Handler] | None] = queue.Queue()
        self._worker = threading.Thread(
            target=self._run_worker, name="kothaflow-jobs", daemon=True
        )
        self._worker.start()
        self._closed = False

    def submit(
        self,
        *,
        kind: str,
        handler: Handler,
        mode: str = "professional",
        output_language: str = "auto",
        language_mode: str = "bn",
        temp_path: Path | None = None,
        duration_ms: int | None = None,
    ) -> JobRecord:
        if self._closed:
            raise RuntimeError("The job service is shutting down.")
        job = JobRecord(
            id=str(uuid.uuid4()),
            kind=kind,
            mode=mode,
            output_language=output_language,
            language_mode=language_mode,
            temp_path=temp_path,
            duration_ms=duration_ms,
        )
        with self._lock:
            self._prune_locked()
            self._jobs[job.id] = job
        self._queue.put((job, handler))
        return job

    def get(self, job_id: str) -> JobRecord | None:
        with self._lock:
            return self._jobs.get(job_id)

    def active(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                job.snapshot()
                for job in self._jobs.values()
                if job.status in {"queued", "running"}
            ]

    def cancel(self, job_id: str) -> JobRecord | None:
        with self._lock:
            job = self._jobs.get(job_id)
        if not job:
            return None
        job.cancel_event.set()
        if job.status == "queued":
            job.update(status="cancelled", stage="cancelled", message="Cancelled", progress=None)
            self._cleanup_temp(job)
        elif job.status in {"running", "queued"}:
            job.update(stage="cancelling", message="Cancelling", progress=None)
        return job

    def shutdown(self) -> None:
        self._closed = True
        with self._lock:
            for job in self._jobs.values():
                job.cancel_event.set()
        self._queue.put(None)

    def _run_worker(self) -> None:
        while True:
            item = self._queue.get()
            if item is None:
                return
            job, handler = item
            if job.cancel_event.is_set() or job.status == "cancelled":
                job.update(status="cancelled", stage="cancelled", message="Cancelled", progress=None)
                self._cleanup_temp(job)
                continue
            job.update(
                status="running",
                stage="starting",
                progress=0,
                message="Starting local engine",
            )
            try:
                handler(job, job.cancel_event)
                if job.cancel_event.is_set():
                    self._mark_cancelled(job)
                elif job.status == "running":
                    # A handler must explicitly complete, fail or mark partial. This prevents
                    # an incomplete pipeline from ever looking successful.
                    job.update(
                        status="error",
                        stage="failed",
                        progress=None,
                        message="The processing job ended unexpectedly.",
                        error_code="job_incomplete",
                        error_message="The processing job ended unexpectedly.",
                    )
            except (TranscribeCancelled, KeyboardInterrupt) as error:
                logger.info("Job %s cancelled", job.id)
                job.update(error_message=str(error) or None)
                self._mark_cancelled(job)
            except (ASRError, LLMError) as error:
                if job.cancel_event.is_set():
                    self._mark_cancelled(job)
                else:
                    logger.warning("Job %s failed: %s", job.id, error.code)
                    job.update(
                        status="error",
                        stage="failed",
                        progress=None,
                        message=str(error),
                        error_code=getattr(error, "code", "processing_error"),
                        error_message=str(error),
                    )
            except Exception:
                logger.exception("Unhandled job failure")
                if job.cancel_event.is_set():
                    self._mark_cancelled(job)
                else:
                    job.update(
                        status="error",
                        stage="failed",
                        progress=None,
                        message="Something went wrong while processing this recording.",
                        error_code="internal_error",
                        error_message="Something went wrong while processing this recording.",
                    )
            finally:
                self._cleanup_temp(job)

    @staticmethod
    def _mark_cancelled(job: JobRecord) -> None:
        job.update(
            status="cancelled",
            stage="cancelled",
            progress=None,
            message="Cancelled",
            error_code=None,
            error_message=None,
        )

    @staticmethod
    def _cleanup_temp(job: JobRecord) -> None:
        if job.temp_path and job.temp_path.exists():
            try:
                job.temp_path.unlink(missing_ok=True)
            except OSError:
                logger.warning("Could not remove temporary recording", exc_info=True)

    def _prune_locked(self) -> None:
        if len(self._jobs) < 80:
            return
        finished = [
            job
            for job in self._jobs.values()
            if job.status in {"completed", "partial", "error", "cancelled"}
        ]
        finished.sort(key=lambda job: job.updated_at)
        for job in finished[: max(0, len(self._jobs) - 60)]:
            self._jobs.pop(job.id, None)
