# Architecture

Flow: signed-in Chrome -> browser tool result -> CLI stdin -> SQLite -> Markdown notes / answers.

1. The lead calls `GET /api/collection/item_list/` from page context in Chrome (`credentials: include`),
   following the returned cursor (3 pages, ~1 s apart). Cookies never leave Chrome.
2. Allowlisted metadata (and transcript text) pass through tool results into the CLI over stdin; JSON is
   an in-memory transport only. Pages are held in memory and published in ONE transaction, only after
   complete pagination; suspicious empty listings never clear prior state.
3. Evidence: English ASR WebVTT fetched in Chrome (credentials omitted); captionless videos fall back to
   the existing TikTok reader via its `--output-root` temp output (3 min cap, <=2 per run), read once,
   persisted to SQLite, scratch deleted.
4. The note and the `distilled` status commit in one transaction; `notes/<id>.md` is exported afterwards
   and can be regenerated from SQLite without redistilling.
5. Answers query notes ordered by last complete scan position (unverified recency proxy) and cite videos.

Module plan (~4 files): `db`, `browser-reader`, `evidence`, `cli`. A minimal singleton lease prevents
overlapping runs. Attempts capped at 3; failures stay visible; `Retry-After` ends a run.
Runs: daily 9:00 America/Chicago, <=10 videos, 15 min budget (schedule created later by Skippy).
