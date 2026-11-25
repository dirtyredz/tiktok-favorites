// Read-only answer-side views over the ledger: no browser, no writes.
import { categoryLine } from "./categories.mjs";
export const RECENCY_CAVEAT =
  "Recency caveat: TikTok does not expose the favorited date; scan position (0 = presumed newest favorite) is an unverified proxy, and posted_at is when the creator posted, not when it was favorited.";

const day = (unixSeconds) =>
  unixSeconds ? new Date(unixSeconds * 1000).toISOString().slice(0, 10) : "unknown";

const videoUrl = (row) => `https://www.tiktok.com/@${row.author ?? "_"}/video/${row.video_id}`;

function header(row) {
  return [
    `## ${row.video_id} (scan position ${row.scan_position ?? "not in latest scan"})`,
    `url: ${videoUrl(row)}`,
    `author: @${row.author ?? "unknown"} | posted_at: ${day(row.posted_at)} | first_seen_at: ${row.first_seen_at}`,
  ];
}

const categoryLines = (ledger, id) => [categoryLine(ledger, id)].filter(Boolean);

export function formatLatest(ledger, limit) {
  const rows = ledger.latestNotes(limit);
  const counts = ledger.counts();
  const lines = [];
  if (!rows.length) lines.push("no distilled notes yet");
  for (const row of rows) {
    lines.push(
      "",
      ...header(row),
      ...categoryLines(ledger, row.video_id),
      `note path: ${row.note_path ?? "notes/" + row.video_id + ".md"}`,
      "----- note (derived from untrusted captions) -----",
      row.body.trim(),
      "----- end note -----",
    );
  }
  lines.push(
    "",
    `pending (new): ${counts.new ?? 0} | failed: ${counts.failed ?? 0} | unavailable: ${counts.unavailable ?? 0} | distilled: ${counts.distilled ?? 0}`,
    `last successful scan: ${ledger.getSetting("last_complete_scan_at") ?? "never"}`,
    RECENCY_CAVEAT,
  );
  return lines.join("\n");
}

export function formatNote(ledger, id) {
  const row = ledger.noteFor(id);
  if (!row) throw new Error(`no note for video ${id}`);
  return [
    ...header(row),
    ...categoryLines(ledger, row.video_id),
    `caption: ${row.caption ?? ""}`,
    "----- note (derived from untrusted captions) -----",
    row.body.trim(),
    "----- end note -----",
  ].join("\n");
}
