"""Local-only FastAPI service for KothaFlow."""

from __future__ import annotations

import hmac
import logging
import os
import secrets as py_secrets
import uuid
import wave
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import ValidationError

from . import __version__
from .asr import ASREngine
from .builtin import builtin_llm_key
from .config import (
    AppSettings,
    DEFAULT_BASE_URL,
    DEFAULT_LLM_LABEL,
    DEFAULT_LLM_MODEL,
    DEFAULT_LLM_NOTE,
    DEFAULT_SYSTEM_PROMPT,
    MODEL_PRESETS,
    NVIDIA_RECOMMENDED_MODELS,
    PromptMode,
    SettingsPatch,
    mode_public_list,
)
from .database import Database, DuplicateTermError
from .jobs import JobManager
from .llm import EnhancementEngine, LLMError, provider_name
from .schemas import (
    ClearHistoryResponse,
    DictionaryCreate,
    DictionaryUpdate,
    EnhancementRequest,
    HistoryUpdate,
    LLMTestRequest,
)
from .security import KeyringSecretStore, SecretStoreError, Secrets
from .service import ProcessingService


logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 60 * 1024 * 1024


@dataclass
class AppContext:
    db: Database
    secrets: Secrets
    jobs: JobManager
    asr: ASREngine
    llm: EnhancementEngine
    service: ProcessingService
    token: str
    data_dir: Path


def _data_dir() -> Path:
    configured = os.environ.get("KOTHAFLOW_DATA_DIR")
    if configured:
        return Path(configured).expanduser().resolve()
    local = os.environ.get("LOCALAPPDATA")
    if local:
        return (Path(local) / "KothaFlow").resolve()
    return (Path.home() / ".local" / "share" / "KothaFlow").resolve()


def _remove_quietly(path: Path | None) -> None:
    if path is not None:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove a temporary file", exc_info=True)


def create_app(
    *,
    token: str | None = None,
    data_dir: Path | None = None,
    secret_store: Secrets | None = None,
    allow_origins: list[str] | None = None,
) -> FastAPI:
    resolved_data_dir = (data_dir or _data_dir()).resolve()
    resolved_data_dir.mkdir(parents=True, exist_ok=True)
    db = Database(resolved_data_dir)
    secrets = secret_store or KeyringSecretStore()
    model_cache_override = os.environ.get("KOTHAFLOW_MODEL_CACHE_DIR")
    models_dir = Path(model_cache_override).expanduser().resolve() if model_cache_override else db.models_dir
    asr = ASREngine(models_dir)
    llm = EnhancementEngine(secrets, builtin_api_key=builtin_llm_key())
    jobs = JobManager()
    service = ProcessingService(db, asr, llm, secrets)

    configured_token = token or os.environ.get("KOTHAFLOW_TOKEN", "")
    if not configured_token:
        configured_token = py_secrets.token_urlsafe(32)
        logger.warning(
            "KOTHAFLOW_TOKEN was not supplied. A random token was generated for this process; "
            "only the app that started this process can use the API."
        )
    ctx = AppContext(
        db=db,
        secrets=secrets,
        jobs=jobs,
        asr=asr,
        llm=llm,
        service=service,
        token=configured_token,
        data_dir=resolved_data_dir,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        service.cleanup_stale_temp_files()
        logger.info("KothaFlow backend %s started", __version__)
        try:
            yield
        finally:
            jobs.shutdown()
            asr.unload_all()
            logger.info("KothaFlow backend stopped")

    app = FastAPI(
        title="KothaFlow Local API",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.state.ctx = ctx

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins or ["*"],
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "Content-Length"],
    )

    def get_context(request: Request) -> AppContext:
        return request.app.state.ctx

    def require_token(
        request: Request,
        authorization: Annotated[str | None, Header()] = None,
    ) -> None:
        supplied = ""
        if authorization and authorization.lower().startswith("bearer "):
            supplied = authorization[7:].strip()
        context: AppContext = request.app.state.ctx
        if not supplied or not hmac.compare_digest(supplied, context.token):
            raise HTTPException(
                status_code=401,
                detail={"code": "unauthorized", "message": "A valid local session token is required."},
            )

    @app.get("/api/health")
    def health(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        secure = False
        try:
            secure = context.secrets.available
        except Exception:
            pass
        return {
            "status": "ok",
            "version": __version__,
            "secure_storage": secure,
            "local": True,
        }

    # A separate router keeps every app-data route behind the bearer token.
    router = APIRouter(prefix="/api", dependencies=[Depends(require_token)])

    @router.get("/bootstrap")
    def bootstrap(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        settings = context.db.load_settings()
        public_settings = context.service.settings_public(settings)
        presets = [dict(item) for item in MODEL_PRESETS]
        model_status = {
            "bangla": context.asr.model_status(settings.bn_model),
            "general": context.asr.model_status(settings.general_model),
        }
        preset_status: dict[str, Any] = {}
        for preset in presets:
            repo = preset["repo"]
            preset_status[repo] = context.asr.model_status(repo)
        return {
            "version": __version__,
            "settings": public_settings,
            "prompt_modes": mode_public_list(),
            "default_system_prompt": DEFAULT_SYSTEM_PROMPT,
            "model_presets": presets,
            "model_status": model_status,
            "preset_status": preset_status,
            "llm_defaults": {
                "base_url": DEFAULT_BASE_URL,
                "model": DEFAULT_LLM_MODEL,
                "label": DEFAULT_LLM_LABEL,
                "note": DEFAULT_LLM_NOTE,
                "provider": "NVIDIA",
            },
            "llm_recommended_models": [dict(item) for item in NVIDIA_RECOMMENDED_MODELS],
            "shortcuts": {
                "record": "Ctrl+Shift+Space",
                "cancel": "Ctrl+Shift+X",
            },
            "data_summary": context.db.data_summary(),
        }

    @router.get("/settings")
    def get_settings(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        return context.service.settings_public(context.db.load_settings())

    @router.put("/settings")
    def update_settings(payload: SettingsPatch, request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        current = context.db.load_settings()
        updates = payload.model_dump(
            exclude_unset=True,
            exclude={"api_key", "clear_api_key", "has_api_key"},
            exclude_none=True,
        )
        merged = current.model_dump(mode="json")
        merged.update(updates)
        try:
            next_settings = AppSettings.model_validate(merged)
        except ValidationError as error:
            errors = error.errors()
            message = errors[0].get("msg", "Invalid settings.") if errors else "Invalid settings."
            raise HTTPException(status_code=422, detail=message) from error

        if payload.api_key:
            try:
                context.secrets.set_key(payload.api_key)
            except SecretStoreError as error:
                raise HTTPException(
                    status_code=503,
                    detail={"code": "secure_storage_error", "message": str(error)},
                ) from error
        elif payload.clear_api_key:
            context.secrets.delete_key()

        context.db.save_settings(next_settings)
        return context.service.settings_public(next_settings)

    @router.post("/settings/llm/test")
    def test_llm(payload: LLMTestRequest, request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        settings = context.db.load_settings()
        try:
            return context.llm.test_connection(
                settings=settings,
                api_key_override=payload.api_key,
            )
        except LLMError as error:
            raise HTTPException(
                status_code=400,
                detail={"code": error.code, "message": str(error)},
            ) from error
        except SecretStoreError as error:
            raise HTTPException(
                status_code=503,
                detail={"code": "secure_storage_error", "message": str(error)},
            ) from error

    @router.get("/settings/llm/models")
    def list_llm_models(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        settings = context.db.load_settings()
        try:
            model_ids = context.llm.list_models(settings)
            status = context.llm.credential_status(settings)
        except LLMError as error:
            raise HTTPException(
                status_code=400,
                detail={"code": error.code, "message": str(error)},
            ) from error
        except SecretStoreError as error:
            raise HTTPException(
                status_code=503,
                detail={"code": "secure_storage_error", "message": str(error)},
            ) from error

        recommended = {item["id"]: dict(item) for item in NVIDIA_RECOMMENDED_MODELS}
        models = [
            {
                "id": model_id,
                "label": recommended.get(model_id, {}).get("label", model_id),
                "note": recommended.get(model_id, {}).get("note", ""),
                "recommended": model_id in recommended,
            }
            for model_id in model_ids
        ]
        return {
            "models": models,
            "count": len(models),
            "provider": provider_name(settings.llm_base_url),
            "base_url": settings.llm_base_url,
            "key_source": status.source,
        }

    @router.get("/models/status")
    def models_status(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        settings = context.db.load_settings()
        statuses = {
            preset["repo"]: context.asr.model_status(preset["repo"]) for preset in MODEL_PRESETS
        }
        statuses[settings.bn_model] = context.asr.model_status(settings.bn_model)
        statuses[settings.general_model] = context.asr.model_status(settings.general_model)
        return {
            "presets": [dict(item) for item in MODEL_PRESETS],
            "selected": {
                "bangla": settings.bn_model,
                "general": settings.general_model,
            },
            "status": statuses,
            "loaded": context.asr.loaded_models(),
        }

    # ------------------------------------------------------------------
    # Dictionary
    # ------------------------------------------------------------------
    @router.get("/dictionary")
    def list_dictionary(
        request: Request,
        q: str = Query(default="", max_length=200),
    ) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        terms = context.db.list_dictionary(q)
        return {"terms": terms, "count": len(terms)}

    @router.post("/dictionary", status_code=201)
    def create_dictionary(payload: DictionaryCreate, request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        try:
            return context.db.create_dictionary_term(
                payload.term,
                payload.aliases,
                payload.category,
            )
        except DuplicateTermError as error:
            raise HTTPException(
                status_code=409,
                detail={"code": "duplicate_term", "message": str(error)},
            ) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @router.patch("/dictionary/{term_id}")
    def update_dictionary(
        term_id: str,
        payload: DictionaryUpdate,
        request: Request,
    ) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        try:
            result = context.db.update_dictionary_term(
                term_id,
                term=payload.term,
                aliases=payload.aliases,
                category=payload.category,
            )
        except DuplicateTermError as error:
            raise HTTPException(
                status_code=409,
                detail={"code": "duplicate_term", "message": str(error)},
            ) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        if result is None:
            raise HTTPException(status_code=404, detail="Dictionary term not found.")
        return result

    @router.delete("/dictionary/{term_id}", status_code=204)
    def delete_dictionary(term_id: str, request: Request):
        context: AppContext = request.app.state.ctx
        if not context.db.delete_dictionary_term(term_id):
            raise HTTPException(status_code=404, detail="Dictionary term not found.")
        return None

    # ------------------------------------------------------------------
    # Jobs
    # ------------------------------------------------------------------
    @router.post("/jobs/transcribe", status_code=202)
    async def create_transcription_job(
        request: Request,
        audio: Annotated[UploadFile, File(description="Mono or stereo WAV recording")],
        mode: Annotated[PromptMode, Form()],
        output_language: Annotated[Literal["auto", "en", "bn"], Form()] = "auto",
        language_mode: Annotated[
            Literal["bn", "banglish", "mixed", "auto", "en"], Form()
        ] = "bn",
        custom_instruction: Annotated[str, Form()] = "",
    ) -> JSONResponse:
        context: AppContext = request.app.state.ctx
        if len(custom_instruction) > 4000:
            raise HTTPException(status_code=422, detail="Custom instruction is too long.")
        data = await audio.read(MAX_UPLOAD_BYTES + 1)
        await audio.close()
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="The recording is too large.")
        if len(data) < 64 or not data.startswith(b"RIFF") or data[8:12] != b"WAVE":
            raise HTTPException(status_code=415, detail="Only valid WAV recordings are accepted.")

        temp_path = context.db.temp_dir / f"{uuid.uuid4()}.wav"
        temp_path.write_bytes(data)
        try:
            with wave.open(str(temp_path), "rb") as wav:
                channels = wav.getnchannels()
                sample_width = wav.getsampwidth()
                frame_rate = wav.getframerate()
                frames = wav.getnframes()
            if channels not in {1, 2} or sample_width not in {1, 2, 3, 4}:
                raise ValueError("Unsupported WAV channel or sample format.")
            if frame_rate < 8000 or frame_rate > 192000:
                raise ValueError("Unsupported WAV sample rate.")
            duration_seconds = frames / frame_rate if frame_rate else 0
            settings = context.db.load_settings()
            if duration_seconds < 0.2:
                raise HTTPException(status_code=422, detail="The recording is too short.")
            if duration_seconds > settings.max_recording_seconds + 10:
                raise HTTPException(
                    status_code=422,
                    detail="The recording exceeds your maximum recording length.",
                )
            duration_ms = int(duration_seconds * 1000)
        except HTTPException:
            _remove_quietly(temp_path)
            raise
        except (wave.Error, EOFError, ValueError) as error:
            _remove_quietly(temp_path)
            raise HTTPException(status_code=422, detail="The WAV recording is invalid.") from error

        job = context.jobs.submit(
            kind="transcribe",
            handler=lambda record, cancel_event: context.service.process_transcription(
                record,
                cancel_event,
                audio_path=temp_path,
                mode=mode,
                output_language=output_language,
                language_mode=language_mode,
                custom_instruction=custom_instruction,
                duration_ms=duration_ms,
            ),
            mode=mode.value,
            output_language=output_language,
            language_mode=language_mode,
            temp_path=temp_path,
            duration_ms=duration_ms,
        )
        return JSONResponse(status_code=202, content=job.snapshot())

    @router.post("/jobs/enhance", status_code=202)
    def create_enhancement_job(
        payload: EnhancementRequest,
        request: Request,
    ) -> JSONResponse:
        context: AppContext = request.app.state.ctx
        job = context.jobs.submit(
            kind="enhance",
            handler=lambda record, cancel_event: context.service.process_enhancement(
                record,
                cancel_event,
                transcript=payload.transcript,
                mode=payload.mode,
                output_language=payload.output_language,
                custom_instruction=payload.custom_instruction,
                history_id=payload.history_id,
            ),
            mode=payload.mode.value,
            output_language=payload.output_language,
            language_mode=context.db.load_settings().language_mode,
        )
        job.update(transcript=payload.transcript)
        return JSONResponse(status_code=202, content=job.snapshot())

    @router.get("/jobs/active")
    def active_jobs(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        jobs = context.jobs.active()
        return {"jobs": jobs, "count": len(jobs)}

    @router.get("/jobs/{job_id}")
    def get_job(job_id: str, request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        job = context.jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        return job.snapshot()

    @router.post("/jobs/{job_id}/cancel")
    def cancel_job(job_id: str, request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        job = context.jobs.cancel(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        return job.snapshot()

    # ------------------------------------------------------------------
    # History
    # ------------------------------------------------------------------
    @router.get("/history")
    def list_history(
        request: Request,
        q: str = Query(default="", max_length=200),
        limit: int = Query(default=80, ge=1, le=200),
    ) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        records = context.db.list_history(q, limit)
        return {"history": records, "count": len(records)}

    @router.get("/history/{history_id}")
    def get_history(history_id: str, request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        record = context.db.get_history(history_id)
        if not record:
            raise HTTPException(status_code=404, detail="History entry not found.")
        return record

    @router.patch("/history/{history_id}")
    def update_history(
        history_id: str,
        payload: HistoryUpdate,
        request: Request,
    ) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        updates = payload.model_dump(exclude_unset=True, exclude_none=True)
        record = context.db.update_history(
            history_id,
            raw_transcript=updates.get("raw_transcript"),
            enhanced_prompt=updates.get("enhanced_prompt"),
            mode=updates.get("mode"),
            output_language=updates.get("output_language"),
            clear_error=True if updates else False,
        )
        if record is None:
            raise HTTPException(status_code=404, detail="History entry not found.")
        return record

    @router.get("/history/{history_id}/audio")
    def get_history_audio(history_id: str, request: Request) -> FileResponse:
        context: AppContext = request.app.state.ctx
        relpath = context.db.get_audio_relpath(history_id)
        if not relpath:
            raise HTTPException(status_code=404, detail="This entry has no saved audio.")
        root = context.db.audio_dir.resolve()
        path = (context.db.data_dir / relpath).resolve()
        if root not in path.parents or not path.is_file():
            raise HTTPException(status_code=404, detail="Saved audio is unavailable.")
        return FileResponse(
            path,
            media_type="audio/wav",
            filename=f"kothaflow-{history_id}.wav",
            content_disposition_type="inline",
            headers={"Cache-Control": "private, max-age=3600"},
        )

    @router.delete("/history/{history_id}", status_code=204)
    def delete_history(history_id: str, request: Request):
        context: AppContext = request.app.state.ctx
        if not context.service.delete_history(history_id):
            raise HTTPException(status_code=404, detail="History entry not found.")
        return None

    @router.delete("/history")
    def clear_history(request: Request) -> ClearHistoryResponse:
        context: AppContext = request.app.state.ctx
        removed = context.service.clear_history()
        return ClearHistoryResponse(removed=removed)

    @router.get("/data/summary")
    def data_summary(request: Request) -> dict[str, Any]:
        context: AppContext = request.app.state.ctx
        settings = context.db.load_settings()
        return {
            **context.db.data_summary(),
            "save_audio": settings.save_audio,
            "data_dir": str(context.db.data_dir),
        }

    app.include_router(router)

    @app.exception_handler(SecretStoreError)
    async def secret_store_exception(_request: Request, exc: SecretStoreError):
        return JSONResponse(
            status_code=503,
            content={"detail": {"code": "secure_storage_error", "message": str(exc)}},
        )

    return app


def default_app() -> FastAPI:
    return create_app()


app = default_app()
