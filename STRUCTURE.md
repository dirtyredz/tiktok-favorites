# STRUCTURE

Where things live. Buildless Node ESM CLI; no framework.

## Layout

- `src/` - application code: `cli.mjs` (thin command dispatch, the lead's entry point), `db.mjs` (SQLite
  ledger: schema, scan publish, work selection, notes, lease, runs), `browser-reader.js` (self-contained
  page-context functions serialized into the javascript_tool snippet), `receiver.mjs` (one-shot 127.0.0.1
  form-POST intake), `evidence.mjs` (WebVTT parsing, bounded captionless fallback), `box-reader.mjs` (ssh/scp transport to the box reader: one operation owns run id, ssh, scp and remote cleanup), `process.mjs` (bounded child runner), `transcribe.mjs` (ledger-free one-shot behind `cli transcribe <url>`; frames land in a `tiktok-favorites-transcribe-*` temp dir the caller deletes), `query.mjs` (read-only `latest`/`note` views
  for answering), `categories.mjs` (category stdin parsing, atomic replace, listings), `digest.mjs` (generated per-category Markdown digests), `digest-common.mjs` (helpers and atomic write shared by both digests), `profiles.mjs` (store profiles `ai`/`food`: category sets, `profile` setting), `digest-food.mjs` (the food profile's single `food.md`).
- `src/script-run/` - canonical script wrapper `script-run.mjs` + test, copied verbatim (v1.1.0 from `~/.claude/templates/scripts`).
- `scripts/owner/` - owner-run PowerShell steps and `owner-run.test.ps1` (owner-run v1.0.0); not part of unattended runs.
- `scripts/box/` - the box reader: `setup.ps1` (owner-run from local-pc, `-DryRun`, idempotent: copies, provisions, warms), `provision.ps1` + `read.ps1` (run ON box, copied to `G:/tiktok-favorites-ci/`; `read.ps1` is the only part used by unattended runs, over ssh), `readme-box.md` (becomes the README there), `reader/` (`watch.py`, `transcript.py`, `frames.py` copied from the harness's `scripts/tiktok/` plus `warm.py`; the uv dependency blocks of `watch.py` and `warm.py` must stay identical).
- `tests/` - behaviour tests run by `node --test` (one file per `src/` module; `cli.test.mjs` spawns the CLI).
- `agents/` - lead instruction files: `review-favorites.md` (built), `answer-favorites.md` (built), `categorize-favorites.md` (built).
- `data/` - gitignored `favorites.sqlite` (authoritative store).
- `notes/` - gitignored, regenerable Markdown export of notes.
- `docs/digests/` - generated tracked exports (`cli digest`), never hand-edited; `src/digest.mjs` builds them.
- `docs/` - living docs (`ARCHITECTURE`, `DECISIONS`, `FEATURES`, `GOTCHAS`, `ROADMAP`); `docs/plans/` - durable plan `.md` files only (planner telemetry sidecars are gitignored); `docs/items/` - Docket items (via `dk` only).
- `.tmp/` - gitignored scratch, logs (`.tmp/logs/`, `.tmp/owner-runs/`) and disposable evidence.

Root config: `package.json`, `.oxlintrc.json`, `.prettierrc`, `.prettierignore`, `knip.json`, `docket.json`.

Last full review: never
