# Architecture

Flow: signed-in Chrome -> form POST to a one-shot local receiver -> SQLite -> Markdown notes / answers.

1. The lead calls `GET /api/collection/item_list/` from page context in Chrome (`credentials: include`),
   following the returned cursor (3 pages, ~1 s apart). Cookies never leave Chrome.
2. `cli receive` (127.0.0.1, random token, one POST, closes) prints a snippet; the page fetches captions
   (credentials omitted) and submits allowlisted metadata + caption text as a top-level form POST. TikTok's
   CSP blocks fetch() to localhost and the extension blocks returning signed URLs; a navigation is not
   governed by connect-src. The tool result is a short summary, so no transcript is retyped by the model.
   JSON is only the in-memory payload encoding. Pages are held in memory and published in ONE transaction, only after
   complete pagination; suspicious empty listings never clear prior state.
3. Evidence: English ASR WebVTT fetched in Chrome (credentials omitted); captionless videos fall back to
   the TikTok reader running ON box (3 min cap, <=2 per run; never local Whisper). `box-reader` owns the whole
   remote lifecycle in one operation: `ssh box` runs `read.ps1` (yt-dlp + ffmpeg + faster-whisper, CUDA) into
   `G:/tiktok-favorites-ci/runs/<id>`, `scp` copies that run into a local temp root, and the remote run is removed on
   success and on failure. `evidence` shapes the record from the copied files, persists it to SQLite, deletes the scratch.
   `transcribe <url>` runs the same path with no ledger for external hooks.
4. The note and the `distilled` status commit in one transaction; `notes/<id>.md` is exported afterwards
   and can be regenerated from SQLite without redistilling.
5. Categories (schema v2): table `categories(video_id, category, is_primary, why, action, assigned_at)`, PK
   (video_id, category); a partial unique index allows one primary per video and a CHECK requires `action`
   for `harness`/`build-idea`. `categorize` replaces a distilled video's rows in one transaction; migration
   v1 -> v2 is `CREATE TABLE IF NOT EXISTS` (idempotent, data untouched).
6. Answers query notes ordered by last complete scan position (unverified recency proxy) and cite videos.

Modules: `db` (ledger), `browser-reader` (page code), `receiver` (local intake), `evidence` (captions, record shaping), `box-reader` (ssh/scp transport to the box reader), `process` (bounded child runner), `transcribe` (ledger-free one-shot), `query` (read-only formatting for `latest`/`note`, no browser), `categories` (per-video categories), `digest` (generated per-category Markdown exports), `cli`. A minimal singleton lease prevents
overlapping runs. Attempts capped at 3; failures stay visible; `Retry-After` ends a run.
Runs: weekly Mondays 9:00 AM CT (schedule `tiktok-favorites-daily`), all new videos per run, 60 min wall-clock cap; every run ends with `cli digest`.
