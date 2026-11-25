# STRUCTURE

Where things live. Buildless Node ESM CLI; no framework.

## Layout

- `src/` - application code (db, browser reader, evidence, cli; planned ~4 files).
- `src/script-run/` - canonical script wrapper `script-run.mjs` + test, copied verbatim (v1.1.0 from `~/.claude/templates/scripts`).
- `scripts/owner/` - owner-run PowerShell steps and `owner-run.test.ps1` (owner-run v1.0.0); not part of unattended runs.
- `tests/` - behaviour tests run by `node --test`.
- `agents/` - lead instruction files (`review-favorites.md`, `answer-favorites.md`).
- `data/` - gitignored `favorites.sqlite` (authoritative store).
- `notes/` - gitignored, regenerable Markdown export of notes.
- `docs/plans/` - plans; `docs/items/` - Docket items (via `dk` only).
- `.tmp/` - gitignored scratch, logs (`.tmp/logs/`, `.tmp/owner-runs/`) and disposable evidence.

Root config: `package.json`, `.oxlintrc.json`, `.prettierrc`, `.prettierignore`, `knip.json`, `docket.json`.

Last full review: never
