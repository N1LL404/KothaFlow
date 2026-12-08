"""Parallel CT2 model preloader used by maintainers and QA.

The desktop app downloads models through huggingface_hub on first use. This
script is a faster path for local verification on slower links and verifies the
Hugging Face LFS SHA-256 before installing the model.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import httpx

REPO = "SayedShaun/bengali-whisper-medium-ct2"
FILES = [
    "config.json",
    "preprocessor_config.json",
    "tokenizer.json",
    "vocabulary.json",
    "model.bin",
]
CHUNK_SIZE = 12 * 1024 * 1024
WORKERS = 8


def get_model_info(repo: str) -> tuple[dict, list[dict]]:
    with httpx.Client(timeout=60, follow_redirects=True, trust_env=False) as client:
        response = client.get(f"https://huggingface.co/api/models/{repo}?blobs=true")
        response.raise_for_status()
        data = response.json()
    return data, data.get("siblings", [])


def download_small(repo: str, filename: str, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and destination.stat().st_size > 0:
        print(f"  exists {filename} ({destination.stat().st_size:,} bytes)")
        return
    url = f"https://huggingface.co/{repo}/resolve/main/{filename}"
    with httpx.Client(timeout=httpx.Timeout(300, connect=30), follow_redirects=True, trust_env=False) as client:
        response = client.get(url)
        response.raise_for_status()
        destination.write_bytes(response.content)
    print(f"  fetched {filename} ({destination.stat().st_size:,} bytes)")


def download_chunk(
    url: str,
    index: int,
    start: int,
    end: int,
    part_path: Path,
) -> int:
    expected = end - start + 1
    if part_path.exists() and part_path.stat().st_size == expected:
        return expected
    temp = part_path.with_suffix(part_path.suffix + ".tmp")
    headers = {"Range": f"bytes={start}-{end}"}
    for attempt in range(1, 5):
        try:
            written = 0
            with httpx.Client(
                timeout=httpx.Timeout(600, connect=30),
                follow_redirects=True,
                trust_env=False,
            ) as client:
                with client.stream("GET", url, headers=headers) as response:
                    if response.status_code not in {200, 206}:
                        raise RuntimeError(
                            f"chunk {index} returned HTTP {response.status_code}"
                        )
                    with temp.open("wb") as handle:
                        for data in response.iter_bytes(1024 * 1024):
                            handle.write(data)
                            written += len(data)
            if written != expected:
                raise RuntimeError(f"chunk {index}: expected {expected}, got {written}")
            temp.replace(part_path)
            return written
        except Exception as error:
            print(f"  chunk {index} attempt {attempt} failed: {error}")
            if attempt == 4:
                raise
            time.sleep(1.5 * attempt)
    raise RuntimeError("unreachable")


def download_large(
    repo: str,
    filename: str,
    destination: Path,
    expected_size: int,
    expected_sha256: str | None,
) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and destination.stat().st_size == expected_size:
        actual = sha256(destination)
        if not expected_sha256 or actual == expected_sha256:
            print(f"  exists {filename} ({expected_size:,} bytes, checksum ok)")
            return
        destination.unlink()

    url = f"https://huggingface.co/{repo}/resolve/main/{filename}"
    chunk_dir = destination.parent / f".{filename}.chunks"
    chunk_dir.mkdir(parents=True, exist_ok=True)
    ranges: list[tuple[int, int, int, Path]] = []
    for index, start in enumerate(range(0, expected_size, CHUNK_SIZE)):
        end = min(expected_size - 1, start + CHUNK_SIZE - 1)
        ranges.append((index, start, end, chunk_dir / f"chunk-{index:04d}.part"))

    print(
        f"  downloading {filename}: {expected_size:,} bytes in {len(ranges)} chunks "
        f"with {WORKERS} workers"
    )
    started = time.time()
    completed = 0
    progress_lock = threading.Lock()
    next_report = 0

    def report_progress() -> None:
        nonlocal next_report
        now = time.monotonic()
        if now < next_report:
            return
        next_report = now + 5
        elapsed = max(0.001, time.time() - started)
        print(
            f"    {completed:,}/{expected_size:,} bytes "
            f"({completed / expected_size * 100:.1f}%) · {completed / elapsed / 1e6:.2f} MB/s",
            flush=True,
        )

    with ThreadPoolExecutor(max_workers=WORKERS) as executor:
        futures = {
            executor.submit(download_chunk, url, index, start, end, part): (index, end - start + 1)
            for index, start, end, part in ranges
        }
        for future in as_completed(futures):
            written = future.result()
            with progress_lock:
                completed += written
                report_progress()

    temp_output = destination.with_suffix(destination.suffix + ".merge")
    with temp_output.open("wb") as output:
        for _, _, _, part in ranges:
            with part.open("rb") as source:
                shutil.copyfileobj(source, output, length=4 * 1024 * 1024)
    actual_size = temp_output.stat().st_size
    if actual_size != expected_size:
        raise RuntimeError(f"assembled file size mismatch: {actual_size} != {expected_size}")
    actual_sha = sha256(temp_output)
    if expected_sha256 and actual_sha != expected_sha256:
        temp_output.unlink(missing_ok=True)
        raise RuntimeError(
            f"checksum mismatch for {filename}: {actual_sha} != {expected_sha256}"
        )
    temp_output.replace(destination)
    shutil.rmtree(chunk_dir, ignore_errors=True)
    print(
        f"  installed {filename} ({expected_size:,} bytes, sha256 {actual_sha[:16]}…) "
        f"in {time.time() - started:.1f}s"
    )


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(8 * 1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", default=REPO)
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path(os.environ.get("LOCALAPPDATA", Path.home()))
        / "KothaFlow Dev"
        / "backend",
    )
    args = parser.parse_args()

    info, siblings = get_model_info(args.repo)
    lookup = {item["rfilename"]: item for item in siblings}
    destination = args.data_dir / "qa-models" / args.repo.replace("/", "--")
    destination.mkdir(parents=True, exist_ok=True)
    (destination / ".source.json").write_text(
        json.dumps(
            {"repo": args.repo, "revision": info.get("sha"), "downloaded_at": time.time()},
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"Downloading {args.repo} @ {info.get('sha', 'main')} to {destination}")

    for filename in FILES:
        if filename not in lookup:
            raise SystemExit(f"Repository does not contain {filename}")
        item = lookup[filename]
        lfs = item.get("lfs") or {}
        size = int(lfs.get("size") or item.get("size") or 0)
        sha = lfs.get("sha256")
        target = destination / filename
        if filename == "model.bin":
            if not size:
                raise SystemExit("Could not determine model.bin size")
            download_large(args.repo, filename, target, size, sha)
        else:
            download_small(args.repo, filename, target)

    print(f"READY {destination}")
    print(f"SIZE {(sum(p.stat().st_size for p in destination.iterdir() if p.is_file())):,} bytes")


if __name__ == "__main__":
    main()
