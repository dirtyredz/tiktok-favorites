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
- **Reuse the existing TikTok reader unmodified** via `--output-root`; no edits to shared harness scripts.
- **Recency is unverified**: collection order is not proven favorite-time order; posted date != favorited date.
- **Statuses** `new/distilled/failed/unavailable/skipped`; a distilled item is never redistilled.
- **Deferred** (Docket when needed): retention, capacity guard, configurable settings, retry ladder, digests.
- **Tooling**: oxlint + Prettier + knip (fast gate); script standard copied from harness templates.
