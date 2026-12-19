# Features

`transcribe <url>` (ledger-free one-shot for external hooks, transcription on box only, exit 2 on any box failure) is built; its output format is in `src/transcribe.mjs` and the usage text.

Built and run live (2026-11-25): scan of the owner's AI collection complete (79 returned of 83 shown, 78 with captions); backfill 78 distilled, 1 failed (`9000000000000000002`, a 4 s clip that needs visuals; deliberately left failed, no reopen command); captionless fallback ran live (28 s, whisper + 8 frames; since moved to box, see DECISIONS); independent validator compare PASS at 904f355. Remaining post-apply: Skippy's weekly schedule `tiktok-favorites-daily` (Mondays 9:00 AM CT, first run 2026-11-30) and checking its first scheduled run in the SQLite run table (`node src/cli.mjs status`).

Features:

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

Schedule: the weekly Command Deck schedule `tiktok-favorites-daily` (Mondays 9:00 AM CT) exists; only the post-apply check of its first run (2026-11-30) is pending.

- **Food profile**: `init --profile food` in a separate `--home` store switches categories to `dinner`/`treats`/`other` (no action field) and `digest` to one `food.md` (Snacks/treats, Dinner, Other; entries in collection order, newest saved first; posts <=30 days old marked `[posted <=30d]`, no reordering). Default profile `ai` is unchanged.
- **Categories**: each distilled video has one primary category (`reminder`, `harness`, `build-idea`, `learn`)
  plus optional secondaries, each with a one-line why (and an action for harness/build-idea). `cli categorize`,
  `uncategorized`, `list --category C [--secondary]`, `categories`; `status` shows `uncategorized=N`; `latest`/`note`
  show the categories. Workflow: `agents/categorize-favorites.md`; review runs categorize each new note.
- **Digests**: `cli digest [--out DIR]` regenerates `docs/digests/{reminder,harness,build-idea,learn}.md` from SQLite
  (front matter, category intro, one section per video with URL, role, why, action); deterministic and atomic.
  Every scheduled run ends with it, so the knowledge index always has current category digests.
