---
id: dk-c4ba052d
type: task
created: 2026-11-25
status: todo
since: 2026-11-25
area:
priority: P3
rank: n
parent:
fixes: []
blocked_by: []
relates: []
---
# CLI rewrites the SQLite file bytes on every call (even usage/read-only)

Validator (.tmp/validator-report3.md): every `node src/cli.mjs` call, including usage and read-only commands, opens the DB and rewrites its bytes (content unchanged), so a byte hash cannot prove a run was read-only. Fix: don't open the DB for usage/help, and write the schema version only when it differs. Files: src/cli.mjs, src/db.mjs.
