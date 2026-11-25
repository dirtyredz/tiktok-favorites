import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseCategories, setCategories } from "../src/categories.mjs";
import { openDb } from "../src/db.mjs";
import { renderDigest, writeDigests } from "../src/digest.mjs";

const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), "digest-"));
  dirs.push(dir);
  return dir;
};

const scan = (ids) => ({
  collectionId: "123",
  complete: true,
  reason: null,
  pages: [{ cursor: "0", nextCursor: String(ids.length), count: ids.length, hasMore: false }],
  items: ids.map((id) => ({
    id,
    author: "maker",
    caption: `Caption for ${id}\nsecond line`,
    postedAt: 1793768786,
  })),
});

function seeded() {
  const db = openDb(":memory:");
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  db.publishScan(scan(["501", "502", "503"]));
  for (const id of ["501", "502", "503"]) db.saveNote(id, `## Summary\n\nSECRET-BODY-${id}\n`);
  const lines = {
    501: "primary: harness | why: hooks idea | action: add a hook\nsecondary: learn | why: also teaches",
    502: "primary: harness | why: skills | action: write a skill",
    503: "primary: reminder | why: check later",
  };
  for (const [id, text] of Object.entries(lines)) setCategories(db, id, parseCategories(text));
  return db;
}

test("front matter, counts, ordering and action lines", () => {
  const text = renderDigest(seeded(), "harness", "2026-12-01");
  assert.ok(
    text.startsWith(
      '---\ntitle: "Harness ideas from TikTok favorites"\ncategory: harness\ngenerated: 2026-12-01\nvideo_count: 2\n---\n\n# Harness ideas from TikTok favorites\n',
    ),
  );
  assert.ok(text.indexOf("Caption for 501") < text.indexOf("Caption for 502"));
  assert.match(text, /- URL: https:\/\/www\.tiktok\.com\/@maker\/video\/501/);
  assert.match(text, /- Role: primary\n- Why: hooks idea\n- What we'd do: add a hook/);
  assert.doesNotMatch(text, /second line/);
});

test("secondary appears in both files; no action line without action; no note bodies", () => {
  const db = seeded();
  const learn = renderDigest(db, "learn", "2026-12-01");
  assert.match(learn, /video_count: 1/);
  assert.match(learn, /- Role: secondary\n- Why: also teaches\n$/);
  assert.match(renderDigest(db, "harness", "2026-12-01"), /video\/501/);
  for (const c of ["harness", "learn", "reminder"]) {
    assert.doesNotMatch(renderDigest(db, c, "2026-12-01"), /SECRET-BODY/);
  }
});

test("deterministic, atomic, no temp or JSON files, empty category valid", () => {
  const db = seeded();
  const out = join(tmp(), "nested", "digests");
  const now = new Date("2026-12-01T16:00:00Z");
  const first = writeDigests(db, out, now).map((p) => readFileSync(p, "utf8"));
  const second = writeDigests(db, out, now).map((p) => readFileSync(p, "utf8"));
  assert.deepEqual(first, second);
  assert.deepEqual(readdirSync(out).sort(), [
    "build-idea.md",
    "harness.md",
    "learn.md",
    "reminder.md",
  ]);
  assert.match(readFileSync(join(out, "build-idea.md"), "utf8"), /video_count: 0\n---/);
  assert.match(first[0], /generated: 2026-12-01/);
});

test("cli digest writes under the temp home and runs no git", () => {
  const home = tmp();
  const r = spawnSync(process.execPath, [CLI, "--home", home, "digest"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(home, "docs", "digests", "harness.md")));
  assert.equal(existsSync(join(home, ".git")), false);
});
