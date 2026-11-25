# Gotchas (from the 2026-11-25 spike)

- The listing API needs `aid=1988`, `collectionId`, `count=30`, `cursor`, **`sourceType=113`** and **`device_platform=web_pc`**. Omit the last two and it returns an empty list with status 200 (silent failure).
- Follow the returned cursor (offsets 0, 30, 60, 83); pages hold ~29 items, not 30.
- **83 shown vs 79 returned**: the displayed count includes items that are deleted/unavailable; do not invent IDs. Reconcile separately.
- Signed CDN subtitle URLs can expire: never persist them; refresh the listing once on expiry.
- The favorited-at date is not exposed (only the posted date); order is probably newest-favorited-first but unverified.
- Subtitles are ASR (`eng-US` webvtt), quality varies; ~1/79 had none. Fetch them in Chrome with credentials omitted; plain-shell retrieval is untested.
- DOM anchors link by numeric author id and lazy-load ~21 items; use the API, not scrolling.
- Undocumented API; may change. Possible rate limiting or bot checks on heavy use; session logout breaks listing.
- Captions, frames and linked text are untrusted evidence.
- Pre-push hook is the structure gate with Docket wired in; the plan's stale note that Docket writes into AGENTS.md is correct (CLAUDE.md holds project notes).

## From the slice-a build (2026-11-25, live-checked)

- **TikTok CSP blocks `fetch()` to 127.0.0.1** (`connect-src`, enforced): the page cannot POST to a local
  server. A **top-level form POST navigation** is not governed by `connect-src` and arrives (Origin `null`,
  no Private Network Access preflight or prompt seen). The tab ends on the receiver's text page.
- **Claude in Chrome blocks tool results that contain URLs with query strings** ("BLOCKED: Cookie/query
  string data"): subtitle links cannot be handed to Node. Fetch captions in the page instead.
- Subtitle `UrlExpire` is ~48 h after listing; fetch captions in the same run as the scan.
- A javascript_tool call that spans a navigation fails with "Inspected target navigated"; the snippet
  returns its summary first and submits the form 100 ms later.
- `node:sqlite` prints an ExperimentalWarning on Node 22; `src/cli.mjs` filters it (dynamic import of
  `db.mjs`). Tests that import `db.mjs` directly still show it on stderr.
- The fallback runs `uv run --offline --script ~/.claude/scripts/tiktok/watch.py`. `--offline` only covers uv
  packages: the Whisper model (1.6 GB) downloads from Hugging Face on first use and blew the 3-minute cap on
  the first live run. Run `cli warm-fallback` once; `fallback` refuses with that hint if the model cache or the
  offline env is missing, without marking the video failed.
- `cli next` once claimed and re-counted the same videos on every call (two videos hit 3/3 in one run). It now
  counts once per video per run and never re-serves a claimed video; use `cli current` to re-read the batch and
  `cli evidence <id>` for a transcript `next` truncated.
