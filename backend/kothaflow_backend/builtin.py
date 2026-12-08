"""Resolve the optional built-in NVIDIA prototype credential.

Development can provide KOTHAFLOW_BUILTIN_LLM_KEY. Release builds may embed a
base64 value in the generated, gitignored kothaflow_backend._builtin_secret
module. The key is never exposed through the HTTP API.
"""

from __future__ import annotations

import base64
import logging
import os

logger = logging.getLogger(__name__)

_ENV_KEY = "KOTHAFLOW_BUILTIN_LLM_KEY"


def builtin_llm_key() -> str | None:
    env_value = os.environ.get(_ENV_KEY, "").strip()
    if env_value:
        return env_value
    try:
        from ._builtin_secret import API_KEY_B64  # type: ignore[attr-defined]

        if not API_KEY_B64:
            return None
        return base64.b64decode(API_KEY_B64).decode("utf-8").strip() or None
    except ImportError:
        return None
    except Exception:
        logger.warning("The embedded built-in LLM credential could not be decoded")
        return None
