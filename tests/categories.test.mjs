import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseCategories, setCategories } from "../src/categories.mjs";
import { SCHEMA_VERSION, openDb } from "../src/db.mjs";

const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const homes = [];
after(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })));

const scan = (ids) => ({
  collectionId: "123",
  complete: true,
  reason: null,
  pages: [{ cursor: "0", nextCursor: String(ids.length), count: ids.length, hasMore: false }],
  items: ids.map((id) => ({ id, author: "maker", caption: `c${id}`, postedAt: 1793768786 })),
});

function cli(home, args, input) {
  const r = spawnSync(process.execPath, [CLI, "--home", home, ...args], {
    input,
    encoding: "utf8",
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function seeded() {
  const db = openDb(":memory:");
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  db.publishScan(scan(["401", "402", "403", "404"]));
  db.saveNote("402", "## Summary\n\nSecond video summary.\n");
  db.saveNote("401", "## Summary\n\nFirst video summary.\n");
  db.saveNote("403", "## Summary\n\nThird.\n");
  return db;
}

const parse = (text) => parseCategories(text);

test("parses the line format with primary, secondary, why and action", () => {
  const entries = parse(
    "primary: harness | why: improves hooks | action: add a hook | with pipe\nsecondary: learn | why: reference\n",
  );
  assert.deepEqual(entries, [
    {
      category: "harness",
      isPrimary: true,
      why: "improves hooks",
      action: "add a hook | with pipe",
    },
    { category: "learn", isPrimary: false, why: "reference", action: null },
  ]);
});

test("rejects bad input: no primary, two primaries, duplicates, missing action or why", () => {
  assert.throws(() => parse("secondary: learn | why: x"), /exactly one primary/);
  assert.throws(
    () => parse("primary: learn | why: x\nprimary: reminder | why: y"),
    /exactly one primary/,
  );
  assert.throws(() => parse("primary: learn | why: x\nsecondary: learn | why: y"), /only once/);
  assert.throws(() => parse("primary: harness | why: x"), /harness needs an "action:"/);
  assert.throws(
    () => parse("primary: learn | why: x\nsecondary: build-idea | why: y"),
    /build-idea needs/,
  );
  assert.throws(() => parse("primary: learn"), /needs a "why:"/);
  assert.throws(() => parse("primary: stuff | why: x"), /unknown category/);
  assert.throws(() => parse('{"primary":"learn"}'), /expected "primary/);
});

test("only distilled videos can be categorized, and replace is atomic", () => {
  const db = seeded();
  const good = parse("primary: learn | why: ref");
  assert.throws(() => setCategories(db, "404", good), /only distilled/);
  assert.throws(() => setCategories(db, "999", good), /unknown video/);
  setCategories(db, "401", good);
  setCategories(db, "401", parse("primary: reminder | why: do it\nsecondary: learn | why: ref"));
  const rows = db.db.prepare("SELECT category, is_primary FROM categories ORDER BY category").all();
  assert.deepEqual(
    rows.map((r) => [r.category, r.is_primary]),
    [
      ["learn", 0],
      ["reminder", 1],
    ],
  );
  // A failing replacement (action missing past the parser) rolls back and keeps the old rows.
  assert.throws(() =>
    setCategories(db, "401", [{ category: "harness", isPrimary: true, why: "w", action: null }]),
  );
  assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM categories").get().n, 2);
});

test("the schema itself enforces one primary and action for harness/build-idea", () => {
  const db = seeded();
  const insert = db.db.prepare(
    "INSERT INTO categories (video_id, category, is_primary, why, action, assigned_at) VALUES (?, ?, ?, ?, ?, 'now')",
  );
  insert.run("401", "learn", 1, "w", null);
  assert.throws(() => insert.run("401", "reminder", 1, "w", null), /UNIQUE/);
  assert.throws(() => insert.run("401", "harness", 0, "w", null), /CHECK/);
});

test("migration from schema v1 keeps data and is idempotent", () => {
  const home = mkdtempSync(join(tmpdir(), "tf-mig-"));
  homes.push(home);
  const path = join(home, "data", "favorites.sqlite");
  const first = openDb(path);
  first.setSetting("collection_id", "123");
  first.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  first.publishScan(scan(["401"]));
  first.saveNote("401", "note");
  first.db.exec("DROP TABLE categories; PRAGMA user_version = 1");
  first.close();
  const migrated = openDb(path);
  assert.equal(migrated.db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  assert.equal(migrated.video("401").status, "distilled");
  assert.equal(migrated.counts().uncategorized, 1);
  setCategories(migrated, "401", parse("primary: learn | why: ref"));
  migrated.close();
  const again = openDb(path);
  assert.equal(again.counts().uncategorized, 0);
  assert.equal(again.db.prepare("SELECT COUNT(*) AS n FROM categories").get().n, 1);
  again.close();
});

test("CLI: categorize, uncategorized, list, categories, status, note; no JSON files", () => {
  const home = mkdtempSync(join(tmpdir(), "tf-cat-"));
  homes.push(home);
  const db = openDb(join(home, "data", "favorites.sqlite"));
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  db.publishScan(scan(["401", "402", "403"]));
  db.saveNote("402", "## Summary\n\nSecond video summary.\n");
  db.saveNote("401", "## Summary\n\nFirst video summary.\n");
  db.close();

  const open = cli(home, ["uncategorized"]);
  assert.match(
    open.out,
    /^401 \| https:\/\/www\.tiktok\.com\/@maker\/video\/401 \| @maker \| First video summary\./m,
  );
  assert.ok(open.out.indexOf("401 |") < open.out.indexOf("402 |"));
  assert.match(open.out, /uncategorized: 2$/m);
  assert.match(cli(home, ["status"]).out, /uncategorized=2/);

  assert.equal(cli(home, ["categorize", "403"], "primary: learn | why: x").code, 1);
  const bad = cli(home, ["categorize", "401"], "primary: harness | why: x");
  assert.equal(bad.code, 1);
  assert.match(bad.err, /harness needs an "action:"/);

  const ok = cli(
    home,
    ["categorize", "401"],
    "primary: harness | why: better hooks | action: add a Stop hook\nsecondary: learn | why: reference\n",
  );
  assert.equal(ok.code, 0, ok.err);
  assert.equal(cli(home, ["categorize", "402"], "primary: reminder | why: try it").code, 0);
  assert.match(cli(home, ["uncategorized"]).out, /no uncategorized videos/);

  const harness = cli(home, ["list", "--category", "harness"]).out;
  assert.match(harness, /## 401 \(primary, scan position 0\)/);
  assert.match(harness, /why: better hooks/);
  assert.match(harness, /action: add a Stop hook/);
  assert.match(harness, /note path: notes\/401\.md/);
  assert.match(cli(home, ["list", "--category", "learn"]).out, /no videos in learn/);
  assert.match(cli(home, ["list", "--category", "learn", "--secondary"]).out, /## 401 \(secondary/);
  assert.equal(cli(home, ["list", "--category", "nope"]).code, 1);

  const counts = cli(home, ["categories"]).out;
  assert.match(counts, /harness: primary=1 secondary=0/);
  assert.match(counts, /learn: primary=0 secondary=1/);
  assert.match(counts, /uncategorized: 0/);

  assert.match(cli(home, ["note", "401"]).out, /categories: harness \(primary\), learn/);
  assert.match(cli(home, ["latest"]).out, /categories: reminder \(primary\)/);

  const files = readdirSync(home, { recursive: true }).map(String);
  assert.deepEqual(
    files.filter((f) => f.endsWith(".json")),
    [],
  );
});
