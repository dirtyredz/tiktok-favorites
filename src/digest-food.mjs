// Food-profile digest: one generated food.md, sections Snacks/treats, Dinner, Other; collection order (newest saved first).
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SCAN_ORDER = "v.scan_position IS NULL, v.scan_position, v.first_seen_at";
const SECTIONS = [
  ["treats", "Snacks/treats"],
  ["dinner", "Dinner"],
  ["other", "Other"],
];
const DAY = 86400;
const RECENT_DAYS = 30;

const chicagoDate = (instant) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);

const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
const videoUrl = (row) => `https://www.tiktok.com/@${row.author ?? "_"}/video/${row.video_id}`;
const shortTitle = (row) => {
  const line = oneLine((row.caption ?? "").split("\n")[0]);
  return (line || `Video ${row.video_id}`).slice(0, 80);
};

export function renderFoodDigest(ledger, now = new Date()) {
  const rows = ledger.db
    .prepare(
      `SELECT v.video_id, v.author, v.caption, v.posted_at, v.scan_position, c.category, c.why
       FROM categories c JOIN videos v USING (video_id)
       WHERE c.is_primary = 1 ORDER BY ${SCAN_ORDER}, v.video_id`,
    )
    .all();
  const cutoff = now.getTime() / 1000 - RECENT_DAYS * DAY;
  const isNew = (row) => row.posted_at != null && row.posted_at >= cutoff;
  const entry = (row) => {
    const posted = row.posted_at == null ? "unknown" : chicagoDate(new Date(row.posted_at * 1000));
    const marker = isNew(row) ? "[posted <=30d] " : "";
    return `- ${marker}**${shortTitle(row)}** — ${videoUrl(row)} — posted ${posted} — scan position ${row.scan_position ?? "n/a"} — ${oneLine(row.why)}`;
  };
  const sections = SECTIONS.flatMap(([category, label]) => {
    const mine = rows.filter((row) => row.category === category);
    return [`## ${label}`, "", ...(mine.length ? mine.map(entry) : ["_none_"]), ""];
  });
  const counts = SECTIONS.map(([category]) => rows.filter((r) => r.category === category).length);
  return [
    "---",
    'title: "Food favorites from TikTok"',
    `generated: ${chicagoDate(now)}`,
    `video_count: ${rows.length}`,
    `treats: ${counts[0]}`,
    `dinner: ${counts[1]}`,
    `other: ${counts[2]}`,
    "---",
    "",
    "# Food favorites from TikTok",
    "",
    `TikTok does not expose the date a video was saved. Entries are in collection order, which was verified to be newest-saved-first (checked against the AI collection's scan history), so scan position (0 = most recently saved) is the saved-recently signal. The date shown is the creator's POSTED date; entries posted within ${RECENT_DAYS} days of generation carry [posted <=30d], which marks the posted date only and does not reorder.`,
    "",
    ...sections,
  ]
    .join("\n")
    .replace(/\n+$/, "\n");
}

// Writes food.md via temp file + rename; never touches git. Returns the written path.
export function writeFoodDigest(ledger, outDir, now = new Date()) {
  mkdirSync(outDir, { recursive: true });
  const target = join(outDir, "food.md");
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, renderFoodDigest(ledger, now));
  renameSync(temp, target);
  return target;
}
