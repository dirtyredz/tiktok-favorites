# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["yt-dlp[default,curl-cffi]", "faster-whisper", "av<19", "nvidia-cublas-cu12", "nvidia-cudnn-cu12>=9,<10"]
# ///
"""Download one TikTok into a fresh directory, then prepare transcript and visual evidence."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
import time
from urllib.parse import urlparse

from frames import evenly, run, video_frames
from transcript import caption_candidates, caption_text, whisper


class Logger:
    def debug(self, message):
        if not message.startswith("[debug]"):
            print(message, file=sys.stderr)

    info = debug
    warning = debug
    error = debug


def is_short_link(parsed):
    return parsed.hostname in ("vm.tiktok.com", "vt.tiktok.com") or (
        parsed.hostname in ("tiktok.com", "www.tiktok.com")
        and re.fullmatch(r"/t/[A-Za-z0-9_-]+/?", parsed.path) is not None)


def validate_url(url):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or parsed.hostname not in (
            "tiktok.com", "www.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"):
        raise ValueError("Supply a tiktok.com, vm.tiktok.com or vt.tiktok.com post URL.")
    if not is_short_link(parsed) and not re.search(r"/(video|photo)/\d+", parsed.path):
        raise ValueError("Supply a single video/photo post, not a profile, feed or live stream.")
    return url


def fetch(ydl, url):
    from yt_dlp.networking import Request
    with ydl.urlopen(Request(url, headers={"Referer": "https://www.tiktok.com/"})) as response:
        return response.read()


def slideshow(ydl, url, output):
    """Photo posts are not supported by the video extractor; use TikTok's public page data."""
    page = fetch(ydl, url).decode("utf-8")
    match = re.search(r'<script[^>]+id=["\x27]__UNIVERSAL_DATA_FOR_REHYDRATION__["\x27][^>]*>(.*?)</script>', page, re.S)
    if not match:
        raise RuntimeError("TikTok photo page has no public post data (login, region or extractor change).")
    detail = json.loads(match[1])["__DEFAULT_SCOPE__"]["webapp.video-detail"]
    item = detail.get("itemInfo", {}).get("itemStruct", {})
    images = item.get("imagePost", {}).get("images", [])
    if not images:
        raise RuntimeError("TikTok returned no slideshow images; the post may require login.")
    frames = []
    for index in evenly(list(range(len(images))), 40):
        links = images[index].get("imageURL", {}).get("urlList", [])
        if not links:
            raise RuntimeError(f"Slide {index + 1} has no image URL.")
        raw = output / f"slide_{index + 1:03d}.image"
        raw.write_bytes(fetch(ydl, links[0]))
        name = f"slide_{index + 1:03d}.jpg"
        run("ffmpeg", "-v", "error", "-i", str(raw), "-frames:v", "1", "-vf",
            "scale=-2:'min(720,ih)'", "-q:v", "3", str(output / name))
        raw.unlink()
        frames.append(f"slide {index + 1} (no playback timestamp)\t{name}")
    music = item.get("music", {})
    audio_url = music.get("playUrl")
    if not audio_url:
        raise RuntimeError("Slideshow has no accessible audio track to transcribe.")
    audio = output / "media.audio"
    audio.write_bytes(fetch(ydl, audio_url))
    created = item.get("createTime")
    info = {"id": item.get("id"), "uploader": item.get("author", {}).get("uniqueId"),
            "description": item.get("desc", ""), "duration": music.get("duration"),
            "upload_date": datetime.fromtimestamp(int(created), timezone.utc).strftime("%Y%m%d") if created else None,
            "view_count": item.get("stats", {}).get("playCount"), "webpage_url": url,
            "tags": [t.get("hashtagName") for t in item.get("textExtra", []) if t.get("hashtagName")],
            "slide_count": len(images)}
    (output / "info.json").write_text(json.dumps(item, ensure_ascii=False), encoding="utf-8")
    return info, audio, frames


def download(ydl, url, output):
    if is_short_link(urlparse(url)):
        with ydl.urlopen(url) as response:
            url = response.url
        validate_url(url)
    if "/photo/" in urlparse(url).path:
        return slideshow(ydl, url, output)
    # TikTok's extractor only discovers captions when these flags are enabled.
    # Download captions ourselves so a broken caption URL can fall back to Whisper.
    ydl.params.update(writesubtitles=True, writeautomaticsub=True)
    info = ydl.extract_info(url, download=False)
    if not info or info.get("_type") in ("playlist", "multi_video"):
        raise RuntimeError("Expected one TikTok post.")
    ydl.params.update(writesubtitles=False, writeautomaticsub=False)
    ydl.process_info(info)
    candidates = [p for p in output.glob("media.*") if p.suffix not in (".json", ".part", ".ytdl")]
    if len(candidates) != 1:
        raise RuntimeError("Download did not produce exactly one media file.")
    (output / "info.json").write_text(json.dumps(ydl.sanitize_info(info), ensure_ascii=False), encoding="utf-8")
    return info, candidates[0], None


def transcribe(ydl, info, media, output, force):
    transcript = output / "transcript.txt"
    if not force:
        for _, source, language, caption in caption_candidates(info):
            try:
                data = caption.get("data")
                if data is None:
                    data = fetch(ydl, caption["url"]).decode("utf-8-sig")
                text = caption_text(data)
                if text:
                    transcript.write_text(text + "\n", encoding="utf-8")
                    return {"source": source, "language": language}
            except Exception as error:
                print(f"Caption unavailable ({language}): {error}", file=sys.stderr)
    audio = output / "audio.wav"
    run("ffmpeg", "-v", "error", "-i", str(media), "-vn", "-ac", "1", "-ar", "16000", str(audio))
    return whisper(audio, transcript)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", type=validate_url)
    parser.add_argument("--cookies-from-browser", choices=("chrome", "edge", "firefox"))
    parser.add_argument("--force-whisper", action="store_true", help="Ignore TikTok captions and transcribe audio")
    parser.add_argument("--output-root", type=Path, help="Parent for a NEW run directory (default: TEMP/claude-tiktok)")
    args = parser.parse_args()
    output = None
    started = time.monotonic()
    try:
        for executable in ("ffmpeg", "ffprobe"):
            if not shutil.which(executable):
                raise RuntimeError(f"{executable} is not on PATH. Open a fresh shell after installing ffmpeg via WinGet.")
        from yt_dlp import YoutubeDL
        from yt_dlp.version import __version__
        root = args.output_root or Path(tempfile.gettempdir()) / "claude-tiktok"
        root.mkdir(parents=True, exist_ok=True)
        identity = re.search(r"/(?:video|photo)/(\d+)", args.url)
        prefix = (identity[1] if identity else "tiktok") + "-" + datetime.now().strftime("%Y%m%d-%H%M%S") + "-"
        output = Path(tempfile.mkdtemp(prefix=prefix, dir=root)).resolve()
        print(str(output), flush=True)
        options = {"outtmpl": str(output / "media.%(ext)s"), "format": "best[ext=mp4]/best",
                   "noplaylist": True, "logger": Logger(), "quiet": True, "noprogress": True,
                   "socket_timeout": 30, "retries": 2, "extractor_retries": 2}
        if args.cookies_from_browser:
            options["cookiesfrombrowser"] = (args.cookies_from_browser,)
        with YoutubeDL(options) as ydl:
            info, media, frames = download(ydl, args.url, output)
            source = transcribe(ydl, info, media, output, args.force_whisper)
            frames = frames if frames is not None else video_frames(media, output)
        (output / "frames.txt").write_text("\n".join(frames) + "\n", encoding="utf-8")
        metadata = {key: info.get(key) for key in ("id", "uploader", "creator", "description", "duration",
                    "upload_date", "view_count", "like_count", "comment_count", "repost_count", "webpage_url", "slide_count")}
        metadata.update(hashtags=info.get("tags") or re.findall(r"#([^\s#]+)", info.get("description") or ""),
                        transcript=source, frame_count=len(frames), yt_dlp_version=__version__)
        (output / "meta.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"output_dir": str(output), "transcript": source, "frames": len(frames),
                          "elapsed_seconds": round(time.monotonic() - started, 2)}), flush=True)
        return 0
    except Exception as error:
        print(f"ERROR: {error}\nFor login/private/age restrictions, retry with --cookies-from-browser chrome "
              "(or edge/firefox), using a browser where you can access the post. For extractor errors, "
              "retry with uv run --upgrade-package yt-dlp --script. Cookies cannot unlock posts your account cannot view.", file=sys.stderr)
        if output:
            print(json.dumps({"output_dir": str(output), "error": str(error)}), flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
