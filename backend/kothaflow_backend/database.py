"""SQLite persistence for settings, local history and the personal dictionary."""

from __future__ import annotations

import json
import logging
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .config import AppSettings, PromptMode

logger = logging.getLogger(__name__)

DEFAULT_CATEGORIES = {"Technical", "Product", "Company", "Personal", "Other"}


class DuplicateTermError(Exception):
    pass


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _json_load_list(value: str | None) -> list[str]:
    if not value:
        return []
    try:
        parsed = json.loads(value)
        if isinstance(parsed, list):
            return [str(item) for item in parsed if str(item).strip()]
    except (TypeError, ValueError):
        pass
    return []


class Database:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.path = data_dir / "kothaflow.db"
        self.audio_dir = data_dir / "audio"
        self.temp_dir = data_dir / "tmp"
        self.models_dir = data_dir / "models"
        for directory in (data_dir, self.audio_dir, self.temp_dir, self.models_dir):
            directory.mkdir(parents=True, exist_ok=True)
        self.initialize()

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=15, check_same_thread=False)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=15000")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self) -> None:
        with self.connection() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS history (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    output_language TEXT NOT NULL,
                    language_mode TEXT NOT NULL,
                    raw_transcript TEXT NOT NULL,
                    enhanced_prompt TEXT,
                    duration_ms INTEGER,
                    audio_relpath TEXT,
                    asr_model TEXT,
                    enhancement_model TEXT,
                    error_code TEXT
                );

                CREATE INDEX IF NOT EXISTS history_created_idx
                    ON history(created_at DESC);

                CREATE TABLE IF NOT EXISTS dictionary (
                    id TEXT PRIMARY KEY,
                    term TEXT NOT NULL,
                    aliases TEXT NOT NULL DEFAULT '[]',
                    category TEXT NOT NULL DEFAULT 'Other',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE UNIQUE INDEX IF NOT EXISTS dictionary_term_nocase_idx
                    ON dictionary(term COLLATE NOCASE);
                """
            )

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------
    def load_settings(self) -> AppSettings:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT value FROM settings WHERE key = ?", ("app",)
            ).fetchone()
        if not row:
            return AppSettings()
        try:
            data = json.loads(row["value"])
            return AppSettings.model_validate(data)
        except Exception:
            logger.exception("Stored settings were invalid; using defaults")
            return AppSettings()

    def save_settings(self, settings: AppSettings) -> None:
        payload = settings.model_dump(mode="json")
        with self.connection() as connection:
            connection.execute(
                """
                INSERT INTO settings(key, value) VALUES('app', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (json.dumps(payload, ensure_ascii=False),),
            )

    # ------------------------------------------------------------------
    # Dictionary
    # ------------------------------------------------------------------
    @staticmethod
    def _dictionary_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "term": row["term"],
            "aliases": _json_load_list(row["aliases"]),
            "category": row["category"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_dictionary(self, query: str = "") -> list[dict[str, Any]]:
        query = query.strip()
        with self.connection() as connection:
            if query:
                pattern = f"%{query}%"
                rows = connection.execute(
                    """
                    SELECT * FROM dictionary
                    WHERE term LIKE ? COLLATE NOCASE
                       OR aliases LIKE ? COLLATE NOCASE
                       OR category LIKE ? COLLATE NOCASE
                    ORDER BY term COLLATE NOCASE
                    """,
                    (pattern, pattern, pattern),
                ).fetchall()
            else:
                rows = connection.execute(
                    "SELECT * FROM dictionary ORDER BY term COLLATE NOCASE"
                ).fetchall()
        return [self._dictionary_row(row) for row in rows]

    def create_dictionary_term(
        self,
        term: str,
        aliases: list[str] | None = None,
        category: str = "Other",
    ) -> dict[str, Any]:
        term = term.strip()
        if not term:
            raise ValueError("Term cannot be empty.")
        aliases = _unique_aliases(aliases or [], term)
        category = category if category in DEFAULT_CATEGORIES else "Other"
        now = utc_now()
        record_id = str(uuid.uuid4())
        try:
            with self.connection() as connection:
                connection.execute(
                    """
                    INSERT INTO dictionary(id, term, aliases, category, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (record_id, term, json.dumps(aliases, ensure_ascii=False), category, now, now),
                )
        except sqlite3.IntegrityError as error:
            raise DuplicateTermError(f"“{term}” is already in your dictionary.") from error
        return {
            "id": record_id,
            "term": term,
            "aliases": aliases,
            "category": category,
            "created_at": now,
            "updated_at": now,
        }

    def update_dictionary_term(
        self,
        term_id: str,
        *,
        term: str | None = None,
        aliases: list[str] | None = None,
        category: str | None = None,
    ) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT * FROM dictionary WHERE id = ?", (term_id,)
            ).fetchone()
            if not row:
                return None
            next_term = (term if term is not None else row["term"]).strip()
            if not next_term:
                raise ValueError("Term cannot be empty.")
            next_aliases = (
                _unique_aliases(aliases, next_term)
                if aliases is not None
                else _json_load_list(row["aliases"])
            )
            next_category = category if category in DEFAULT_CATEGORIES else row["category"]
            now = utc_now()
            try:
                connection.execute(
                    """
                    UPDATE dictionary
                    SET term = ?, aliases = ?, category = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        next_term,
                        json.dumps(next_aliases, ensure_ascii=False),
                        next_category,
                        now,
                        term_id,
                    ),
                )
            except sqlite3.IntegrityError as error:
                raise DuplicateTermError(f"“{next_term}” is already in your dictionary.") from error
            return {
                "id": term_id,
                "term": next_term,
                "aliases": next_aliases,
                "category": next_category,
                "created_at": row["created_at"],
                "updated_at": now,
            }

    def delete_dictionary_term(self, term_id: str) -> bool:
        with self.connection() as connection:
            cursor = connection.execute("DELETE FROM dictionary WHERE id = ?", (term_id,))
            return cursor.rowcount > 0

    # ------------------------------------------------------------------
    # History
    # ------------------------------------------------------------------
    @staticmethod
    def _history_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "mode": row["mode"],
            "output_language": row["output_language"],
            "language_mode": row["language_mode"],
            "raw_transcript": row["raw_transcript"],
            "enhanced_prompt": row["enhanced_prompt"],
            "duration_ms": row["duration_ms"],
            "has_audio": bool(row["audio_relpath"]),
            "asr_model": row["asr_model"],
            "enhancement_model": row["enhancement_model"],
            "error_code": row["error_code"],
        }

    def create_history(
        self,
        *,
        raw_transcript: str,
        enhanced_prompt: str | None,
        mode: PromptMode | str,
        output_language: str,
        language_mode: str,
        duration_ms: int | None,
        audio_relpath: str | None,
        asr_model: str,
        enhancement_model: str | None,
        error_code: str | None = None,
        history_id: str | None = None,
    ) -> dict[str, Any]:
        record_id = history_id or str(uuid.uuid4())
        now = utc_now()
        with self.connection() as connection:
            connection.execute(
                """
                INSERT INTO history(
                    id, created_at, updated_at, mode, output_language, language_mode,
                    raw_transcript, enhanced_prompt, duration_ms, audio_relpath,
                    asr_model, enhancement_model, error_code
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record_id,
                    now,
                    now,
                    str(getattr(mode, "value", mode)),
                    output_language,
                    language_mode,
                    raw_transcript,
                    enhanced_prompt,
                    duration_ms,
                    audio_relpath,
                    asr_model,
                    enhancement_model,
                    error_code,
                ),
            )
        return self.get_history(record_id)  # type: ignore[return-value]

    def update_history(
        self,
        history_id: str,
        *,
        raw_transcript: str | None = None,
        enhanced_prompt: str | None = None,
        mode: PromptMode | str | None = None,
        output_language: str | None = None,
        error_code: str | None = None,
        clear_error: bool = False,
        enhancement_model: str | None = None,
    ) -> dict[str, Any] | None:
        assignments: list[str] = []
        values: list[Any] = []
        if raw_transcript is not None:
            assignments.append("raw_transcript = ?")
            values.append(raw_transcript)
        if enhanced_prompt is not None:
            assignments.append("enhanced_prompt = ?")
            values.append(enhanced_prompt)
        if mode is not None:
            assignments.append("mode = ?")
            values.append(str(getattr(mode, "value", mode)))
        if output_language is not None:
            assignments.append("output_language = ?")
            values.append(output_language)
        if error_code is not None:
            assignments.append("error_code = ?")
            values.append(error_code)
        if clear_error:
            assignments.append("error_code = NULL")
        if enhancement_model is not None:
            assignments.append("enhancement_model = ?")
            values.append(enhancement_model)
        if not assignments:
            return self.get_history(history_id)
        assignments.append("updated_at = ?")
        values.append(utc_now())
        values.append(history_id)
        with self.connection() as connection:
            cursor = connection.execute(
                f"UPDATE history SET {', '.join(assignments)} WHERE id = ?",
                tuple(values),
            )
            if cursor.rowcount == 0:
                return None
        return self.get_history(history_id)

    def get_history(self, history_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT * FROM history WHERE id = ?", (history_id,)
            ).fetchone()
        return self._history_row(row) if row else None

    def get_audio_relpath(self, history_id: str) -> str | None:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT audio_relpath FROM history WHERE id = ?", (history_id,)
            ).fetchone()
        return row["audio_relpath"] if row else None

    def list_history(self, query: str = "", limit: int = 80) -> list[dict[str, Any]]:
        limit = max(1, min(int(limit), 200))
        query = query.strip()
        with self.connection() as connection:
            if query:
                escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                pattern = f"%{escaped}%"
                rows = connection.execute(
                    """
                    SELECT * FROM history
                    WHERE raw_transcript LIKE ? ESCAPE '\\'
                       OR COALESCE(enhanced_prompt, '') LIKE ? ESCAPE '\\'
                       OR mode LIKE ? ESCAPE '\\'
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (pattern, pattern, pattern, limit),
                ).fetchall()
            else:
                rows = connection.execute(
                    "SELECT * FROM history ORDER BY created_at DESC LIMIT ?", (limit,)
                ).fetchall()
        return [self._history_row(row) for row in rows]

    def delete_history(self, history_id: str) -> tuple[bool, str | None]:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT audio_relpath FROM history WHERE id = ?", (history_id,)
            ).fetchone()
            if not row:
                return False, None
            connection.execute("DELETE FROM history WHERE id = ?", (history_id,))
        return True, row["audio_relpath"]

    def clear_history(self) -> list[str]:
        with self.connection() as connection:
            rows = connection.execute(
                "SELECT audio_relpath FROM history WHERE audio_relpath IS NOT NULL"
            ).fetchall()
            connection.execute("DELETE FROM history")
        return [row["audio_relpath"] for row in rows]

    def data_summary(self) -> dict[str, int]:
        with self.connection() as connection:
            history_count = connection.execute("SELECT COUNT(*) FROM history").fetchone()[0]
            dictionary_count = connection.execute("SELECT COUNT(*) FROM dictionary").fetchone()[0]
            audio_count = connection.execute(
                "SELECT COUNT(*) FROM history WHERE audio_relpath IS NOT NULL"
            ).fetchone()[0]
        return {
            "history_count": int(history_count),
            "dictionary_count": int(dictionary_count),
            "audio_count": int(audio_count),
        }


def _unique_aliases(aliases: list[str], term: str) -> list[str]:
    result: list[str] = []
    seen = {term.casefold()}
    for alias in aliases:
        cleaned = " ".join(str(alias).split()).strip()
        if not cleaned or cleaned.casefold() in seen:
            continue
        if len(cleaned) > 120:
            cleaned = cleaned[:120].rstrip()
        seen.add(cleaned.casefold())
        result.append(cleaned)
        if len(result) >= 12:
            break
    return result
