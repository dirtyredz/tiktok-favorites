// Generated per-category Markdown digests (minimal exports for the knowledge indexer), built from SQLite only.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { CATEGORIES } from "./categories.mjs";
import {
  SCAN_ORDER,
  atomicWrite,
  chicagoDate,
  oneLine,
  shortTitle,
  videoUrl,
} from "./digest-common.mjs";

const TITLES = {
  reminder: "Reminder",
  harness: "Harness",
  "build-idea": "Build-idea",
  learn: "Learn",
};
const INTROS = {
  reminder:
    "Videos worth being reminded of later: things to do, check or follow up on, rather than something to build or study.",
  harness:
    "Videos about improving the agent harness itself: Claude Code, hooks, agents, skills, MCP servers and workflow changes we could adopt.",
  "build-idea":
    "Videos that suggest something cool to build, a project, tool or feature idea worth turning into real work.",
  learn:
    "Videos worth learning from: techniques, concepts and explanations that inform our thinking without a concrete action.",
};

export function renderDigest(ledger, category, date) {
  const rows = ledger.db
    .prepare(
      `SELECT v.video_id, v.author, v.caption, c.why, c.action, c.is_primary
       FROM categories c JOIN videos v USING (video_id)
       WHERE c.category = ? ORDER BY c.is_primary DESC, ${SCAN_ORDER}, v.video_id`,
    )
    .all(category);
  const label = TITLES[category];
  const sections = rows.map((row) => {
    const lines = [
      `## ${shortTitle(row)}`,
      "",
      `- URL: ${videoUrl(row)}`,
      `- Role: ${row.is_primary ? "primary" : "secondary"}`,
      `- Why: ${oneLine(row.why)}`,
    ];
    if (row.action) lines.push(`- What we'd do: ${oneLine(row.action)}`);
    return lines.join("\n");
  });
  return [
    "---",
    `title: "${label} ideas from TikTok favorites"`,
    `category: ${category}`,
    `generated: ${date}`,
    `video_count: ${rows.length}`,
    "---",
    "",
    `# ${label} ideas from TikTok favorites`,
    "",
    INTROS[category],
    "",
    ...sections.flatMap((section) => [section, ""]),
  ]
    .join("\n")
    .replace(/\n+$/, "\n");
}

// Writes one file per category via temp file + rename; never touches git. Returns the written paths.
export function writeDigests(ledger, outDir, now = new Date()) {
  mkdirSync(outDir, { recursive: true });
  const date = chicagoDate(now);
  return CATEGORIES.map((category) => {
    const target = join(outDir, `${category}.md`);
    atomicWrite(target, renderDigest(ledger, category, date));
    return target;
  });
}
