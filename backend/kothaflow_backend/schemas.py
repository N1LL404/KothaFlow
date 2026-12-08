"""Request models for the local HTTP API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .config import PromptMode


class DictionaryCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    term: str = Field(min_length=1, max_length=120)
    aliases: list[str] = Field(default_factory=list, max_length=12)
    category: Literal["Technical", "Product", "Company", "Personal", "Other"] = "Other"

    @field_validator("aliases")
    @classmethod
    def _aliases(cls, aliases: list[str]) -> list[str]:
        return [alias.strip() for alias in aliases if alias.strip()][:12]


class DictionaryUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    term: str | None = Field(default=None, min_length=1, max_length=120)
    aliases: list[str] | None = Field(default=None, max_length=12)
    category: Literal["Technical", "Product", "Company", "Personal", "Other"] | None = None

    @field_validator("aliases")
    @classmethod
    def _aliases(cls, aliases: list[str] | None) -> list[str] | None:
        if aliases is None:
            return None
        return [alias.strip() for alias in aliases if alias.strip()][:12]


class HistoryUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    raw_transcript: str | None = Field(default=None, min_length=1, max_length=120_000)
    enhanced_prompt: str | None = Field(default=None, min_length=1, max_length=120_000)
    mode: PromptMode | None = None
    output_language: Literal["auto", "en", "bn"] | None = None


class EnhancementRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    transcript: str = Field(min_length=1, max_length=120_000)
    mode: PromptMode
    output_language: Literal["auto", "en", "bn"] = "auto"
    custom_instruction: str = Field(default="", max_length=4000)
    history_id: str | None = Field(default=None, max_length=80)


class LLMTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    api_key: str | None = Field(default=None, max_length=500)


class ClearHistoryResponse(BaseModel):
    removed: int
