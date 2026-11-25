# Features

Built (slices 1-3, `work/slice-a`; not yet run end to end on the live collection):

- **Collection scan** through the signed-in Chrome: `cli receive` prints a page snippet; the page lists the
  collection (returned cursor, ~1 s pacing, statusCode / repeated-cursor checks), fetches needed captions
  (credentials omitted) and form-POSTs everything to a one-shot 127.0.0.1 receiver. One transaction
  publishes a complete scan; incomplete, empty or sharply shrunken scans are rejected and change nothing.
- **Ledger/dedupe**: TEXT video IDs; repeat scans keep first-seen, status and attempts; a distilled video is
  never redistilled; work order is new (collection order) then retryable failed; attempt cap 3.
- **Evidence**: WebVTT captions parsed to `[mm:ss] text` with language/source/coverage; captionless videos
  use the existing TikTok reader (`watch.py`, offline env, 3 min, <=2 per run), transcript + 12 frames
  kept in SQLite, scratch deleted.
- **Notes**: note + `distilled` commit atomically; `notes/<id>.md` is regenerated from SQLite.
- **Runs**: expiring singleton lease with crash takeover, run outcomes in SQLite, `Retry-After` honoured.
- Lead workflow: `agents/review-favorites.md`.

- **Answering** (slice 4, `work/slice-d`): `cli latest [--limit N]` lists distilled notes by latest complete scan
  position with video links, plus pending/failed counts, last scan time and the recency caveat; `cli note <id>`
  prints one. Read-only, no browser. Workflow: `agents/answer-favorites.md`.

Planned: schedule (slice 5).
