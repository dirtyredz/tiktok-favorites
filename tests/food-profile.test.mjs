import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseCategories, setCategories } from "../src/categories.mjs";
import { openDb } from "../src/db.mjs";
import { renderFoodDigest } from "../src/digest-food.mjs";
import { PROFILES, resolveProfile } from "../src/profiles.mjs";

const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const home = () => {
  const dir = mkdtempSync(join(tmpdir(), "food-"));
  dirs.push(dir);
  return dir;
};
const cli = (dir, args, input) =>
  spawnSync(process.execPath, [CLI, "--home", dir, ...args], { encoding: "utf8", input });

const NOW = new Date("2026-12-19T18:00:00Z");
const posted = (daysAgo) => Math.floor(NOW.getTime() / 1000) - daysAgo * 86400;

function seededFood() {
  const db = openDb(":memory:");
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  db.setSetting("profile", "food");
  const specs = [
    ["601", 100, "treats"], // old, scan 0
    ["602", 3, "treats"], // new, scan 1
    ["603", 90, "dinner"],
    ["604", 10, "treats"], // new, scan 3
    ["605", 40, "other"],
  ];
  db.publishScan({
    collectionId: "123",
    complete: true,
    reason: null,
    pages: [{ cursor: "0", nextCursor: "5", count: 5, hasMore: false }],
    items: specs.map(([id, ago]) => ({
      id,
      author: "cook",
      caption: `Recipe ${id}\nmore`,
      postedAt: posted(ago),
    })),
  });
  for (const [id, , category] of specs) {
    db.saveNote(id, "## Summary\n\nx\n");
    setCategories(
      db,
      id,
      parseCategories(`primary: ${category} | why: what ${id} is`, PROFILES.food),
    );
  }
  return db;
}

test("init --profile stores food; unknown rejected; default stays ai", () => {
  const dir = home();
  assert.equal(cli(dir, ["init", "--profile", "food"]).status, 0);
  assert.match(cli(dir, ["categories"]).stdout, /^dinner: .*\ntreats: .*\nother: /);
  const bad = cli(home(), ["init", "--profile", "nope"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown profile nope/);
  assert.equal(resolveProfile(undefined).name, "ai");
  assert.match(cli(home(), ["categories"]).stdout, /^reminder: /);
});

test("food categorize accepts dinner/treats/other without action, rejects reminder", () => {
  const db = openDb(":memory:");
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  db.publishScan({
    collectionId: "123",
    complete: true,
    reason: null,
    pages: [{ cursor: "0", nextCursor: "1", count: 1, hasMore: false }],
    items: [{ id: "701", author: "cook", caption: "c", postedAt: 1 }],
  });
  db.saveNote("701", "## Summary\n\nx\n");
  const [entry] = parseCategories("primary: treats | why: a cookie", PROFILES.food);
  assert.equal(entry.action, null);
  assert.throws(
    () => parseCategories("primary: reminder | why: x", PROFILES.food),
    /unknown category reminder \(use dinner\/treats\/other\)/,
  );
  assert.throws(() => parseCategories("primary: dinner | why: x", PROFILES.ai), /unknown category/);
  assert.throws(
    () => parseCategories("primary: harness | why: x", PROFILES.ai),
    /needs an "action:"/,
  );
});

test("food digest: section order, new marker first, scan order after, posted date", () => {
  const text = renderFoodDigest(seededFood(), NOW);
  assert.match(
    text,
    /^---\ntitle: "Food favorites from TikTok"\ngenerated: 2026-12-19\nvideo_count: 5\ntreats: 3\ndinner: 1\nother: 1\n---/,
  );
  assert.match(text, /POSTED date/);
  const at = (s) => text.indexOf(s);
  assert.ok(at("## Snacks/treats") < at("## Dinner") && at("## Dinner") < at("## Other"));
  assert.ok(at("Recipe 602") < at("Recipe 604") && at("Recipe 604") < at("Recipe 601"));
  assert.match(
    text,
    /- \[NEW <=30d\] \*\*Recipe 602\*\* — https:\/\/www\.tiktok\.com\/@cook\/video\/602 — posted 2026-12-16 — scan position 1 — what 602 is/,
  );
  assert.match(text, /- \*\*Recipe 601\*\* — .* — scan position 0 — /);
  assert.doesNotMatch(text, /\[NEW <=30d\] \*\*Recipe 605/);
});

test("cli digest in a food store writes only food.md", () => {
  const dir = home();
  cli(dir, ["init", "--profile", "food"]);
  const r = cli(dir, ["digest"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(dir, "docs", "digests")), ["food.md"]);
  assert.match(readFileSync(join(dir, "docs", "digests", "food.md"), "utf8"), /video_count: 0/);
});
