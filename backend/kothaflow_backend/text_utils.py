"""Conservative dictionary correction and ASR vocabulary priming."""

from __future__ import annotations

import re
from typing import Any, Iterable


def _word_pattern(value: str) -> re.Pattern[str]:
    return re.compile(r"(?<!\w)" + re.escape(value) + r"(?!\w)", re.IGNORECASE)


def build_vocabulary_terms(dictionary: Iterable[dict[str, Any]]) -> list[str]:
    terms: list[str] = []
    seen: set[str] = set()
    for entry in dictionary:
        for value in [entry.get("term", ""), *entry.get("aliases", [])]:
            cleaned = " ".join(str(value).split()).strip()
            if not cleaned:
                continue
            folded = cleaned.casefold()
            if folded in seen:
                continue
            seen.add(folded)
            terms.append(cleaned)
            if len(terms) >= 80:
                return terms
    return terms


def apply_dictionary_correction(text: str, dictionary: Iterable[dict[str, Any]]) -> str:
    """Replace only explicit aliases with their canonical term.

    This is intentionally conservative: a term's own casing is normalized, and an
    alias only changes when the user supplied that exact alias. No fuzzy guessing.
    """

    if not text.strip():
        return text

    replacements: list[tuple[str, str]] = []
    for entry in dictionary:
        term = str(entry.get("term", "")).strip()
        if not term:
            continue
        aliases = [str(alias).strip() for alias in entry.get("aliases", [])]
        for raw in [*aliases, term]:
            if raw and raw.casefold() != term.casefold():
                replacements.append((raw, term))
            elif raw == term:
                replacements.append((raw, term))

    # Longest forms first prevents a shorter alias from partially replacing a phrase.
    replacements.sort(key=lambda pair: len(pair[0]), reverse=True)
    result = text
    for source, target in replacements:
        result = _word_pattern(source).sub(lambda _match, value=target: value, result)
    return result


_BENGALI_RANGE = re.compile(r"[\u0980-\u09FF]")


def looks_bangla(text: str) -> bool:
    return bool(_BENGALI_RANGE.search(text))
