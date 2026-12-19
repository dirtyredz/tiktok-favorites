// Helpers shared by the generated digests (digest.mjs, digest-food.mjs).
import { renameSync, writeFileSync } from "node:fs";

export const SCAN_ORDER = "v.scan_position IS NULL, v.scan_position, v.first_seen_at";

export const chicagoDate = (instant) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);

export const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
export const videoUrl = (row) =>
  `https://www.tiktok.com/@${row.author ?? "_"}/video/${row.video_id}`;
export const shortTitle = (row) => {
  const line = oneLine((row.caption ?? "").split("\n")[0]);
  return (line || `Video ${row.video_id}`).slice(0, 80);
};

// Temp file + rename so readers never see a half-written digest.
export function atomicWrite(target, text) {
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, target);
}
