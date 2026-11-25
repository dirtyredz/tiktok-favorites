# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["yt-dlp[default,curl-cffi]", "faster-whisper", "av<19", "nvidia-cublas-cu12", "nvidia-cudnn-cu12>=9,<10"]
# ///
"""One-time preparation for the captionless fallback: no video needed.

The dependency block above must stay identical to ~/.claude/scripts/tiktok/watch.py so uv reuses the
same cached environment. Running this script resolves that environment and downloads the Whisper models
the reader tries (CUDA large-v3-turbo, then CPU small).
"""
import sys

from faster_whisper.utils import download_model

for name in ("large-v3-turbo", "small"):
    print(f"warm: fetching Whisper model {name}", file=sys.stderr, flush=True)
    print(download_model(name))
print("warm: ok")
