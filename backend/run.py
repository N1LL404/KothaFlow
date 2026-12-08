"""Development and PyInstaller entry point for the KothaFlow backend."""

from __future__ import annotations

import multiprocessing
import os

import uvicorn


def main() -> None:
    multiprocessing.freeze_support()
    host = os.environ.get("KOTHAFLOW_HOST", "127.0.0.1")
    port = int(os.environ.get("KOTHAFLOW_PORT", "8765"))
    log_level = os.environ.get("KOTHAFLOW_LOG_LEVEL", "info")

    from kothaflow_backend.main import app

    uvicorn.run(
        app,
        host=host,
        port=port,
        log_level=log_level,
        access_log=False,
    )


if __name__ == "__main__":
    main()
