# Roadmap

Slices from `docs/plans/2026-11-25-tiktok-favorites.md` (Chosen scope):

1. Onboard + schema + ledger/dedupe - built (`work/slice-a`).
2. Browser reader + import - built (`work/slice-a`); transport is a form POST to a local receiver.
3. Evidence + distillation notes + export - built; captionless fallback ran live (28 s, whisper + 8 frames).
4. Answer workflow + bounded run/lease + terminal exits (`agents/answer-favorites.md`) - built.
5. Validator acceptance - done at 904f355: live scan complete, backfill 78 distilled / 1 failed (4 s clip, left failed by decision), validator compare PASS at 904f355 and a supplemental compare PASS at e57f898 (all 78 notes mechanically checked, 15-note groundedness sample, two real lead dispatches with the browser withheld; see the plan’s Validation result). The only open item is the post-apply check in step 6.
6. Post-apply: Skippy creates the weekly schedule `tiktok-favorites-daily` (Mondays 9:00 AM CT); the post-apply check is the first Monday scheduled run, 2026-12-01 9:00 AM CT: read it from `node src/cli.mjs status` and the run table (new videos distilled + categorized, digests regenerated, no owner notification).
