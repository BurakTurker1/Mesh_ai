"""Resumably download the pinned official Hunyuan3D mini-turbo shape model.

Run: runtime/hunyuan3d/Scripts/python.exe scripts/download-hunyuan3d-shape.py
The .partial file is resumed with HTTP Range; completed weights are SHA-256 checked
and atomically moved into the project model directory.
"""
import hashlib
import os
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "runtime" / "hunyuan3d" / "models" / "Hunyuan3D-2mini"
REPO = "tencent/Hunyuan3D-2mini"
REVISION = "f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6"
BASE = f"https://huggingface.co/{REPO}/resolve/{REVISION}/"
FILES = {
    "hunyuan3d-dit-v2-mini-turbo/config.yaml": (1664, None),
    "hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors": (3822584202, "bdbcef30dd0149a281e17d5b5b1fdad1122c904e098a42f3100e04e03c247bc4"),
    "LICENSE": (17828, None),
}

def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(8 * 1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

DEST.mkdir(parents=True, exist_ok=True)
for rel, (expected_size, expected_hash) in FILES.items():
    target = DEST / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file() and target.stat().st_size == expected_size:
        actual = digest(target)
        if expected_hash is None or actual == expected_hash:
            print(f"Already verified: {target} ({expected_size} bytes), SHA-256 {actual}")
            continue
        raise SystemExit(f"Existing file checksum mismatch: {target} ({actual})")

    partial = target.with_name(target.name + ".partial")
    offset = partial.stat().st_size if partial.exists() else 0
    if offset > expected_size:
        raise SystemExit(f"Partial file exceeds expected size; preserved for inspection: {partial}")
    if offset == expected_size and offset:
        actual = digest(partial)
        if expected_hash and actual != expected_hash:
            raise SystemExit(f"Complete partial file checksum mismatch; preserved: {partial} ({actual})")
        os.replace(partial, target)
        print(f"Validated complete partial and saved {target} ({expected_size:,} bytes), SHA-256 {actual}", flush=True)
        continue
    headers = {"Range": f"bytes={offset}-"} if offset else {}
    with requests.get(BASE + rel, headers=headers, stream=True, timeout=(30, 180)) as response:
        if offset and response.status_code != 206:
            raise SystemExit(f"Server did not honor resume range ({response.status_code}); partial retained")
        if offset:
            content_range = response.headers.get("Content-Range", "")
            if not content_range.startswith(f"bytes {offset}-"):
                raise SystemExit(f"Unexpected Content-Range {content_range!r}; partial retained")
        response.raise_for_status()
        mode = "ab" if offset else "wb"
        with partial.open(mode) as output:
            last_report = offset
            for block in response.iter_content(chunk_size=8 * 1024 * 1024):
                if block:
                    output.write(block)
                    if output.tell() - last_report >= 256 * 1024 * 1024:
                        print(f"{rel}: {output.tell():,} / {expected_size:,} bytes", flush=True)
                        last_report = output.tell()
    if partial.stat().st_size != expected_size:
        raise SystemExit(f"Incomplete download retained at {partial}: {partial.stat().st_size} / {expected_size} bytes")
    actual = digest(partial)
    if expected_hash and actual != expected_hash:
        raise SystemExit(f"SHA-256 mismatch for {partial}: {actual} != {expected_hash}; partial retained")
    os.replace(partial, target)
    print(f"Saved {target} ({expected_size:,} bytes), SHA-256 {actual}", flush=True)
print(f"Checkpoint ready at {DEST}")
