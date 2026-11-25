# STRUCTURE

Where things live. Buildless Node ESM CLI; no framework.

## Layout

- `src/` - application code: `cli.mjs` (thin command dispatch, the lead's entry point), `db.mjs` (SQLite
  ledger: schema, scan publish, work selection, notes, lease, runs), `browser-reader.js` (self-contained
  page-context functions serialized into the javascript_tool snippet), `receiver.mjs` (one-shot 127.0.0.1
  form-POST intake), `evidence.mjs` (WebVTT parsing, bounded `watch.py` fallback), `query.mjs` (read-only `latest`/`note` views
  for answering), `categories.mjs` (category stdin parsing, atomic replace, listings), `digest.mjs` (generated per-category Markdown digests).
- `src/script-run/` - canonical script wrapper `script-run.mjs` + test, copied verbatim (v1.1.0 from `~/.claude/templates/scripts`).
- `scripts/owner/` - owner-run PowerShell steps and `owner-run.test.ps1` (owner-run v1.0.0); not part of unattended runs.
- `scripts/fallback/` - `warm.py`, the one-time warm-up of the captionless fallback reader (`watch.py` models); not part of unattended runs.
- `tests/` - behaviour tests run by `node --test` (one file per `src/` module; `cli.test.mjs` spawns the CLI).
- `agents/` - lead instruction files: `review-favorites.md` (built), `answer-favorites.md` (built), `categorize-favorites.md` (built).
- `data/` - gitignored `favorites.sqlite` (authoritative store).
- `notes/` - gitignored, regenerable Markdown export of notes.
- `docs/digests/` - generated tracked exports (`cli digest`), never hand-edited; `src/digest.mjs` builds them.
- `docs/` - living docs (`ARCHITECTURE`, `DECISIONS`, `FEATURES`, `GOTCHAS`, `ROADMAP`); `docs/plans/` - durable plan `.md` files only (planner telemetry sidecars are gitignored); `docs/items/` - Docket items (via `dk` only).
- `.tmp/` - gitignored scratch, logs (`.tmp/logs/`, `.tmp/owner-runs/`) and disposable evidence.

Root config: `package.json`, `.oxlintrc.json`, `.prettierrc`, `.prettierignore`, `knip.json`, `docket.json`.

Last full review: never
