# tiktok-favorites

Reviews and distills the owner's TikTok favorites collection (AI section), tracking which videos are already distilled so recurring runs only process new ones.

A weekly scheduled run (Mondays 9:00 AM CT) pulls in new videos silently and regenerates
`docs/digests/*.md` (generated per-category exports from SQLite, not hand-edited) with `node src/cli.mjs digest`.

Before scanning, run `node src/cli.mjs init --collection-url "<your collection URL>"`.
