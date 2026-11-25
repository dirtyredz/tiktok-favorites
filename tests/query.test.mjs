import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.mjs";
import { RECENCY_CAVEAT, formatLatest, formatNote } from "../src/query.mjs";

const scan = (ids) => ({
  collectionId: "123",
  complete: true,
  reason: null,
  pages: [{ cursor: "0", nextCursor: String(ids.length), count: ids.length, hasMore: false }],
  items: ids.map((id) => ({ id, author: "maker", caption: `c${id}`, postedAt: 1793768786 })),
});

function seeded() {
  const db = openDb(":memory:");
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  db.publishScan(scan(["301", "302", "303", "304"]));
  // Distil in reverse so insertion order differs from scan order.
  db.saveNote("303", "note three");
  db.saveNote("301", "note one");
  db.saveNote("302", "note two");
  return db;
}

test("latest orders notes by scan position, newest first", () => {
  const out = formatLatest(seeded(), 20);
  const order = [...out.matchAll(/^## (\d+) \(scan position (\d+)\)/gm)].map((m) => m[1]);
  assert.deepEqual(order, ["301", "302", "303"]);
  assert.match(out, /url: https:\/\/www\.tiktok\.com\/@maker\/video\/301/);
  assert.match(out, /note one/);
});

test("latest honours --limit", () => {
  const out = formatLatest(seeded(), 2);
  assert.match(out, /## 302 /);
  assert.doesNotMatch(out, /## 303 /);
});

test("footer reports pending, failed, last scan and the recency caveat", () => {
  const db = seeded();
  db.mark("304", "failed", "boom");
  const out = formatLatest(db, 20);
  assert.match(out, /pending \(new\): 0 \| failed: 1 \| unavailable: 0 \| distilled: 3/);
  assert.match(out, /last successful scan: 2\d{3}-/);
  assert.ok(out.includes(RECENCY_CAVEAT));
});

test("note prints one note and rejects an unknown id", () => {
  const db = seeded();
  assert.match(formatNote(db, "302"), /note two/);
  assert.throws(() => formatNote(db, "304"), /no note for video 304/);
});

test("empty database still prints a footer with the caveat", () => {
  const out = formatLatest(openDb(":memory:"), 20);
  assert.match(out, /no distilled notes yet/);
  assert.match(out, /last successful scan: never/);
  assert.ok(out.includes(RECENCY_CAVEAT));
});

test("cli latest runs read-only on a fresh home", () => {
  const home = mkdtempSync(join(tmpdir(), "tf-q-"));
  try {
    const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [cli, "--home", home, "latest", "--limit", "5"], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no distilled notes yet/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
