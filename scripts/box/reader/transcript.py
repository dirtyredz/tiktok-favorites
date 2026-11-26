"""Caption normalization and isolated Whisper worker (native CUDA failures cannot kill the CLI)."""
import html
import json
import os
from importlib.metadata import distribution, PackageNotFoundError
import re
import subprocess
import sys
import time
from pathlib import Path


def stamp(seconds):
    seconds = max(0, int(seconds))
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def caption_text(text):
    """SRT/WebVTT, including multiline cues; omit repeated rolling captions."""
    if text.lstrip().startswith("{"):
        data = json.loads(text)
        return "\n".join(f"[{stamp(float(cue['start_time']) / 1000)}] {cue['text'].strip()}"
                         for cue in data.get("utterances", []) if cue.get("text", "").strip())
    lines = []
    previous = None
    for block in re.split(r"\n\s*\n", text.replace("\r", "")):
        match = re.search(r"(?m)^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d+)\s*-->[^\n]*\n(.*)", block, re.S)
        if not match:
            continue
        hours, minutes, seconds, _, body = match.groups()
        body = html.unescape(re.sub(r"<[^>]*>", "", body))
        body = " ".join(body.split())
        if body and body != previous:
            start = int(hours or 0) * 3600 + int(minutes) * 60 + int(seconds)
            lines.append(f"[{stamp(start)}] {body}")
            previous = body
    return "\n".join(lines)


def caption_candidates(info):
    choices = []
    for source in ("subtitles", "automatic_captions"):
        for language, formats in (info.get(source) or {}).items():
            for item in formats:
                if item.get("ext") in ("srt", "vtt", "json"):
                    rank = 0 if language.lower().startswith("en") else 1 if language == info.get("language") else 2
                    choices.append((rank, source, language, item))
    return sorted(choices, key=lambda choice: (choice[0], choice[1] != "subtitles", choice[2]))


def whisper(audio, output):
    started = time.monotonic()
    for device, model, compute in (("cuda", "large-v3-turbo", "float16"), ("cpu", "small", "int8")):
        print(f"Whisper: {model} on {device} (first use may download model)", file=sys.stderr, flush=True)
        result = subprocess.run([sys.executable, str(Path(__file__).resolve()), str(audio),
                                 str(output), device, model, compute], capture_output=True, text=True)
        if result.returncode == 0:
            return {"source": "whisper", "device": device, "model": model,
                    "seconds": round(time.monotonic() - started, 2)}
        print(result.stderr[-4000:], file=sys.stderr)
        if device == "cuda":
            print("CUDA worker failed; retrying CPU small/int8.", file=sys.stderr)
    raise RuntimeError("Whisper failed on CUDA and CPU; see worker errors above.")


def cuda_dlls():
    """Keep DLL directory handles alive for the worker's entire transcription."""
    handles = []
    if not hasattr(os, "add_dll_directory"):
        return handles
    for package, component in (("nvidia-cublas-cu12", "cublas"), ("nvidia-cudnn-cu12", "cudnn")):
        try:
            folder = Path(distribution(package).locate_file(f"nvidia/{component}/bin"))
            if folder.is_dir():
                os.environ["PATH"] = str(folder) + os.pathsep + os.environ.get("PATH", "")
                handles.append(os.add_dll_directory(str(folder)))
        except PackageNotFoundError:
            pass  # Missing wheels still use the existing isolated CPU fallback.
    return handles


def worker():
    dll_handles = cuda_dlls()
    from faster_whisper import WhisperModel
    audio, output, device, model, compute = sys.argv[1:]
    recognizer = WhisperModel(model, device=device, compute_type=compute)
    segments, _ = recognizer.transcribe(audio, vad_filter=True)
    lines = [f"[{stamp(segment.start)}] {segment.text.strip()}" for segment in segments if segment.text.strip()]
    Path(output).write_text("\n".join(lines) + "\n" if lines else "[00:00] [No speech detected]\n", encoding="utf-8")


if __name__ == "__main__":
    worker()
