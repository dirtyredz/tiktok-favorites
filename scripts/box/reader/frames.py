"""Bounded, time-spanning frame sampling with scene changes and visual deduplication."""
import json
import re
import subprocess


def run(*args):
    result = subprocess.run(list(args), capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", "replace")[-3000:])
    return result.stdout


def evenly(values, count):
    if len(values) <= count:
        return values
    return [values[round(i * (len(values) - 1) / (count - 1))] for i in range(count)]


def video_frames(media, output):
    probe = json.loads(run("ffprobe", "-v", "error", "-show_format", "-of", "json", str(media)))
    duration = float(probe["format"]["duration"])
    # Keep temporal coverage even on long videos; reserve half the slots for scene cuts.
    regular = evenly([float(i) for i in range(0, max(1, int(duration)), 2)], 20)
    scene = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(media), "-vf",
                            "scale=160:-2,select='gt(scene,0.3)',showinfo", "-an", "-f", "null", "-"],
                           capture_output=True, text=True)
    if scene.returncode:
        raise RuntimeError(scene.stderr[-3000:])
    cuts = [float(t) for t in re.findall(r"pts_time:([\d.]+)", scene.stderr)]
    times = sorted(set(regular + evenly(cuts, 20)))
    kept, fingerprints = [], []
    for t in times:
        fingerprint = run("ffmpeg", "-v", "error", "-ss", str(t), "-i", str(media),
                          "-frames:v", "1", "-vf", "scale=16:16,format=gray", "-f", "rawvideo", "-")
        if len(fingerprint) != 256:
            continue
        if any(sum(abs(a - b) for a, b in zip(fingerprint, old)) / 256 < 2 for old in fingerprints):
            continue
        name = f"f_{t:08.3f}s.jpg"
        run("ffmpeg", "-v", "error", "-ss", str(t), "-i", str(media), "-frames:v", "1",
            "-vf", "scale=-2:'min(720,ih)'", "-q:v", "3", str(output / name))
        fingerprints.append(fingerprint)
        kept.append(f"{t:.3f}s\t{name}")
    if not kept:
        raise RuntimeError("No video frames could be decoded.")
    return kept
