# Decisions

- **SQLite authority** (`node:sqlite`, Node 22.22.1, no service). Video IDs are TEXT (JS integer precision).
- **"No JSON state"** means no persistent project state in JSON. Docket (harness work-item tracker) and
  the TikTok reader's disposable temp output are allowed (Skippy ruling 2026-11-25). Fallback if the owner
  wants even scratch JSON gone: a small local reader instead of `watch.py`.
- **Cookies stay in Chrome**; listing runs in page context; no cookie export.
- **Transport = form-POST navigation to a one-shot local receiver** (2026-11-25, live-tested): fetch() to
  127.0.0.1 is blocked by TikTok CSP `connect-src`; returning subtitle URLs is blocked by the extension;
  piping ~80 transcripts through tool results and stdin would make the model retype ~240 KB. Overrides the
  plan's "no local HTTP bridge". Guarded by 127.0.0.1 bind, Host check, random token, one accepted POST.
  **Receiver hardening**: binds 127.0.0.1 on a random port per run; per-run random 48-hex token compared with
  `timingSafeEqual`; Host must be `127.0.0.1:<port>` (421 otherwise); exactly one accepted submission, then
  the listener closes (a wrong token, wrong host or oversize body does not consume the slot); default
  timeout 3 min (`--timeout-min`, clamped to 10), then the server closes; body capped at 4 MiB (413, via
  Content-Length or while streaming); the payload is only `JSON.parse`d, never evaluated, and the receiver
  writes nothing itself (the caller imports through the normal SQLite path).
- **Reuse the existing TikTok reader unmodified** via `--output-root`; no edits to shared harness scripts.
- **Recency is unverified**: collection order is not proven favorite-time order; posted date != favorited date.
- **Statuses** `new/distilled/failed/unavailable/skipped`; a distilled item is never redistilled.
- **Deferred** (Docket when needed): retention, capacity guard, configurable settings, retry ladder, and the original rolling, staleness-tracked digest tables (distinct from the generated per-category digest exports in `docs/digests/`, which are implemented; see below).
- **Tooling**: oxlint + Prettier + knip (fast gate); script standard copied from harness templates.
- **Attempts count once per (video, run)** (2026-11-25): `claims(run_id, video_id)` records what `next` handed
  out under the held lease; `next` never re-serves a claimed video in the same run (a second call returns the
  following batch) and never re-counts it, so re-reading cannot burn the 3-attempt cap. `current` re-lists the
  run's claimed unfinished videos read-only; `next` prints transcripts truncated at 12,000 chars with a marker
  and `evidence <id>` prints the full text. Without a lease `next` still counts every call.
- **Transcription runs on box, never on local-pc** (owner ask 2026-11-25): the captionless fallback runs the whole
  reader (`watch.py`: yt-dlp + ffmpeg + faster-whisper, CUDA RTX 2060) on box over `ssh box` (alias `box`; override
  with env `TIKTOK_ANU_HOST`, e.g. `box-byname`). `src/box-reader.mjs` is the transport (ssh `read.ps1`, scp the run
  dir back into the existing temp root, remote cleanup); the reader copies live in `scripts/box/reader/` and are
  deployed by `scripts/box/setup.ps1` into `G:/tiktok-favorites-ci/` (tools in `C:/Tools/tiktok-favorites-ci/`),
  BelowNormal, runs pruned after 1 day. No local fallback: if ssh, the tools, the model cache or the uv env are
  missing the fallback fails loudly ("run `cli warm-fallback`") and the video is not marked failed. local-pc has no
  uv/Whisper/HF cache; the reader still gets no cookies. **Cap stays 3 min** (measured earlier on a local RTX 4050:
  warm 36 s, first use after the model landed 157 s from cold CUDA load); `warm-fallback` (20 min cap) does the
  one-time uv env and model download on box, so the first real run is not a download.
- **Categories** (2026-11-25, owner ask): `reminder` (remember/do), `harness` (improve the Claude harness,
  workflows, hooks, tooling), `build-idea` (a cool thing to build), `learn` (reference). One primary plus optional
  secondaries; `harness`/`build-idea` require an action line. `categorize` takes **line-based stdin**
  (`primary: <cat> | why: ... | action: ...`, `secondary: ...`), never JSON (SQLite-only state ruling); stored in the
  `categories` table (schema v2).
- **Weekly cadence, no owner notification** (2026-11-25, owner ask): the schedule `tiktok-favorites-daily` (name kept) runs
  weekly, Mondays 9:00 AM CT, and processes all new videos per run (batches of 10, 60 min wall-clock cap; leftovers wait
  for the next run). Runs never notify, message or ask the owner; their only output is SQLite, notes, digests and the run
  table. Scheduled runs never commit, push or start a review.
- **Digests are generated minimal exports** (2026-11-25): `cli digest` regenerates `docs/digests/{reminder,harness,build-idea,learn}.md`
  from SQLite only (title, URL, role, why, action; no note bodies or transcripts) so the knowledge indexer can find them.
  They are tracked once; later runs regenerate them in place, uncommitted. SQLite stays authoritative; never hand-edit.
