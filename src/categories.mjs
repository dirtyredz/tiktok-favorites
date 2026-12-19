// Per-video categories: line-based stdin parsing (never JSON), atomic replace, and read-only listings.
import { PROFILES } from "./profiles.mjs";

export const CATEGORIES = PROFILES.ai.categories;
const FIELD_SPLIT = /\s*\|\s*(?=(?:why|action):)/;
const SCAN_ORDER = "v.scan_position IS NULL, v.scan_position, v.first_seen_at";
const PRIMARY_MISSING = `NOT EXISTS (SELECT 1 FROM categories c WHERE c.video_id = v.video_id AND c.is_primary = 1)`;

const videoUrl = (row) => `https://www.tiktok.com/@${row.author ?? "_"}/video/${row.video_id}`;

// Lines: `primary: <category> | why: <text> [| action: <text>]`, then any number of `secondary: ...` lines.
export function parseCategories(text, profile = PROFILES.ai) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const entries = lines.map((line, index) => {
    const at = `line ${index + 1}`;
    const [head, ...fields] = line.split(FIELD_SPLIT);
    const match = /^(primary|secondary):\s*(\S+)$/.exec(head);
    if (!match) throw new Error(`${at}: expected "primary: <category> | why: ..."`);
    const [, role, category] = match;
    if (!profile.categories.includes(category)) {
      throw new Error(`${at}: unknown category ${category} (use ${profile.categories.join("/")})`);
    }
    const entry = { category, isPrimary: role === "primary", why: "", action: "" };
    for (const field of fields) {
      const colon = field.indexOf(":");
      entry[field.slice(0, colon)] = field.slice(colon + 1).trim();
    }
    if (!entry.why) throw new Error(`${at}: ${category} needs a "why:" field`);
    if (profile.actionRequired.includes(category) && !entry.action) {
      throw new Error(`${at}: ${category} needs an "action:" field (what we would actually do)`);
    }
    return { ...entry, action: entry.action || null };
  });
  if (entries.filter((entry) => entry.isPrimary).length !== 1) {
    throw new Error("exactly one primary line is required");
  }
  if (new Set(entries.map((entry) => entry.category)).size !== entries.length) {
    throw new Error("each category may appear only once per video");
  }
  return entries;
}

// Replaces the video's categories in one transaction; only distilled videos can be categorized.
export function setCategories(ledger, videoId, entries) {
  const id = String(videoId);
  ledger.transaction(() => {
    const row = ledger.video(id);
    if (!row) throw new Error(`unknown video ${id}`);
    if (row.status !== "distilled") {
      throw new Error(`video ${id} is ${row.status}; only distilled videos can be categorized`);
    }
    ledger.db.prepare("DELETE FROM categories WHERE video_id = ?").run(id);
    const insert = ledger.db.prepare(
      "INSERT INTO categories (video_id, category, is_primary, why, action, assigned_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const at = ledger.stamp();
    for (const e of entries) insert.run(id, e.category, e.isPrimary ? 1 : 0, e.why, e.action, at);
  });
  return entries.length;
}

export function categoryLine(ledger, videoId) {
  const rows = ledger.db
    .prepare(
      "SELECT category, is_primary FROM categories WHERE video_id = ? ORDER BY is_primary DESC, category",
    )
    .all(String(videoId));
  if (!rows.length) return null;
  return `categories: ${rows.map((r) => `${r.category}${r.is_primary ? " (primary)" : ""}`).join(", ")}`;
}

function summaryLine(body) {
  const lines = String(body).split(/\r?\n/);
  const at = lines.findIndex((line) => /^#+\s*summary/i.test(line.trim()));
  const rest = lines.slice(at + 1).map((line) => line.trim());
  return (rest.find((line) => line && !line.startsWith("#")) ?? "").slice(0, 200);
}

export function formatUncategorized(ledger, limit) {
  const rows = ledger.db
    .prepare(
      `SELECT v.*, n.body FROM videos v JOIN notes n USING (video_id)
       WHERE v.status = 'distilled' AND ${PRIMARY_MISSING} ORDER BY ${SCAN_ORDER} LIMIT ?`,
    )
    .all(limit);
  const lines = rows.map(
    (row) =>
      `${row.video_id} | ${videoUrl(row)} | @${row.author ?? "unknown"} | ${summaryLine(row.body)}`,
  );
  if (!lines.length) lines.push("no uncategorized videos");
  return [...lines, `uncategorized: ${ledger.counts().uncategorized}`].join("\n");
}

export function formatCategoryList(
  ledger,
  category,
  limit,
  includeSecondary,
  profile = PROFILES.ai,
) {
  if (!profile.categories.includes(category)) {
    throw new Error(`--category must be one of ${profile.categories.join("/")}`);
  }
  const rows = ledger.db
    .prepare(
      `SELECT v.*, c.why, c.action, c.is_primary FROM categories c JOIN videos v USING (video_id)
       WHERE c.category = ? AND (c.is_primary = 1 OR ?) ORDER BY ${SCAN_ORDER} LIMIT ?`,
    )
    .all(category, includeSecondary ? 1 : 0, limit);
  if (!rows.length) return `no videos in ${category}`;
  return rows
    .map((row) =>
      [
        `## ${row.video_id} (${row.is_primary ? "primary" : "secondary"}, scan position ${row.scan_position ?? "not in latest scan"})`,
        `url: ${videoUrl(row)}`,
        `author: @${row.author ?? "unknown"}`,
        `why: ${row.why}`,
        `action: ${row.action ?? "-"}`,
        `note path: ${row.note_path ?? "notes/" + row.video_id + ".md"}`,
      ].join("\n"),
    )
    .join("\n\n");
}

export function formatCategoryCounts(ledger, profile = PROFILES.ai) {
  const rows = ledger.db
    .prepare(
      "SELECT category, is_primary, COUNT(*) AS n FROM categories GROUP BY category, is_primary",
    )
    .all();
  const count = (category, primary) =>
    rows.find((r) => r.category === category && r.is_primary === primary)?.n ?? 0;
  const lines = profile.categories.map(
    (category) => `${category}: primary=${count(category, 1)} secondary=${count(category, 0)}`,
  );
  return [...lines, `uncategorized: ${ledger.counts().uncategorized}`].join("\n");
}
