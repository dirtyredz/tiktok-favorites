# tiktok-favorites-ci (box)

Owner: the tiktok-favorites project (local-pc, `~\projects\tiktok-favorites`). Created by
`scripts/box/setup.ps1`; safe to re-run.

Runs the captionless-video reader (yt-dlp + ffmpeg + faster-whisper, CUDA) so local-pc never holds Whisper.

- `reader\` - `watch.py`, `transcript.py`, `frames.py`, `warm.py` (copied from the repo, `scripts/box/reader/`).
- `read.ps1`, `provision.ps1` - the scripts the repo calls over `ssh box`.
- `hf\` - Hugging Face cache (HF_HOME): `large-v3-turbo` and `small` models (~2.4 GB).
- `uv-cache\`, `uv-python\`, `uv-tools\` - uv state; `runs\` - per-run output (pruned after 1 day); `logs\`.
- Tools live in `C:\Tools\tiktok-favorites-ci\bin` (uv, ffmpeg, ffprobe). The machine PATH is never edited.

Runs at BelowNormal priority, one video at a time, at most 2 per weekly run. To remove everything: delete
`G:\tiktok-favorites-ci` and `C:\Tools\tiktok-favorites-ci`.
