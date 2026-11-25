import assert from "node:assert/strict";
import { test } from "node:test";
import { ATTEMPT_CAP, openDb } from "../src/db.mjs";

const BIG = "9000000000000000001"; // beyond Number.MAX_SAFE_INTEGER
const item = (id, extra = {}) => ({
  id,
  author: `a${id.slice(-3)}`,
  caption: `c${id}`,
  postedAt: 1793768786,
  ...extra,
});
const scan = (ids, extra = {}) => ({
  collectionId: "123",
  complete: true,
  reason: null,
  pages: [{ cursor: "0", nextCursor: String(ids.length), count: ids.length, hasMore: false }],
  items: ids.map((id) => item(id)),
  ...extra,
});

function clock(start = "2026-11-25T15:00:00.000Z") {
  let now = new Date(start);
  return { now: () => now, advance: (ms) => (now = new Date(now.getTime() + ms)) };
}

function ledger(time = clock()) {
  const db = openDb(":memory:", { now: time.now });
  db.setSetting("collection_id", "123");
  db.setSetting("collection_url", "https://www.tiktok.com/@example/collection/Test-123");
  return db;
}

test("large IDs round-trip exactly as TEXT", () => {
  const db = ledger();
  assert.ok(Number(BIG) > Number.MAX_SAFE_INTEGER);
  db.publishScan(scan([BIG, "9000000000000000003"]));
  assert.equal(db.video(BIG).video_id, BIG);
  assert.equal(db.eligible(10)[0].video_id, BIG);
  assert.equal(db.getSetting("collection_id"), "123");
});

test("repeat imports preserve first_seen, status and attempts", () => {
  const time = clock();
  const db = ledger(time);
  db.publishScan(scan(["111", "222"]));
  const firstSeen = db.video("111").first_seen_at;
  db.claimNext(1);
  db.saveNote("111", "note body");
  db.mark("222", "failed", "boom");
  time.advance(86_400_000);
  const result = db.publishScan(scan(["333", "222", "111"]));
  assert.deepEqual([result.seen, result.new], [3, 1]);
  const one = db.video("111");
  assert.equal(one.first_seen_at, firstSeen);
  assert.equal(one.status, "distilled");
  assert.equal(one.attempts, 1);
  assert.equal(one.scan_position, 2);
  assert.equal(db.video("222").status, "failed");
  assert.notEqual(one.last_seen_at, firstSeen);
});

test("duplicate items in one scan collapse to one row", () => {
  const db = ledger();
  const result = db.publishScan(scan(["111", "111", "222"]));
  assert.equal(result.seen, 2);
});

test("incomplete, empty, mismatched, malformed and shrunken scans never change state", () => {
  const db = ledger();
  const ids = Array.from({ length: 20 }, (_, i) => String(1000 + i));
  db.publishScan(scan(ids));
  const before = JSON.stringify(db.eligible(100));
  const rejected = [
    scan(["9"], { complete: false, reason: "repeated cursor 30" }),
    scan([]),
    scan(["9"], { collectionId: "42" }),
    scan(["12x"]),
    scan(ids.slice(0, 5)),
    undefined,
  ].map((s) => db.publishScan(s));
  for (const result of rejected) assert.equal(result.published, false, result.reason);
  assert.match(rejected[0].reason, /incomplete scan: repeated cursor/);
  assert.match(rejected[1].reason, /empty scan/);
  assert.match(rejected[4].reason, /suspicious shrink/);
  assert.equal(JSON.stringify(db.eligible(100)), before);
  assert.equal(db.video("9"), null);
  assert.equal(db.lastRuns(10).filter((run) => run.outcome === "rejected").length, rejected.length);
});

test("an empty scan is accepted on an empty ledger", () => {
  assert.equal(ledger().publishScan(scan([])).published, true);
});

test("a failure mid-transaction rolls back the whole publish", () => {
  const db = ledger();
  db.publishScan(scan(["111"]));
  const bad = scan(["222", "333"]);
  const original = db.db.prepare.bind(db.db);
  let calls = 0;
  db.db.prepare = (sql) => {
    const statement = original(sql);
    if (!sql.includes("INSERT INTO videos")) return statement;
    return {
      run: (...args) => {
        calls += 1;
        if (calls === 2) throw new Error("disk full");
        return statement.run(...args);
      },
    };
  };
  assert.throws(() => db.publishScan(bad), /disk full/);
  db.db.prepare = original;
  assert.equal(db.video("222"), null);
  assert.equal(db.video("111").scan_position, 0);
});

test("work selection: new first by position, then retryable failed; attempt cap 3", () => {
  const db = ledger();
  db.publishScan(scan(["300", "100", "200"]));
  db.mark("300", "failed", "x");
  assert.deepEqual(
    db.eligible(10).map((row) => row.video_id),
    ["100", "200", "300"],
  );
  for (let i = 0; i < ATTEMPT_CAP; i += 1) assert.equal(db.claimNext(10).length >= 1, true);
  assert.equal(db.video("100").attempts, ATTEMPT_CAP);
  assert.deepEqual(db.claimNext(10), []);
  assert.equal(db.counts().exhausted, 3);
  assert.ok(db.captionSkipIds().includes("100"));
});

test("note and distilled status commit together; distilled is final", () => {
  const db = ledger();
  db.publishScan(scan(["111"]));
  assert.throws(() => db.saveNote("111", "   "), /empty/);
  assert.equal(db.video("111").status, "new");
  assert.equal(db.saveNote("111", "body"), "notes/111.md");
  const row = db.video("111");
  assert.equal(row.status, "distilled");
  assert.equal(row.note_path, "notes/111.md");
  assert.throws(() => db.saveNote("111", "again"), /already distilled/);
  assert.throws(() => db.mark("111", "failed"), /final/);
  assert.equal(db.notes()[0].body, "body");
  assert.deepEqual(db.eligible(10), []);
});

test("a failed note write leaves the video undistilled", () => {
  const db = ledger();
  db.publishScan(scan(["111"]));
  db.db.exec(
    "CREATE TRIGGER boom BEFORE UPDATE OF status ON videos BEGIN SELECT RAISE(ABORT, 'boom'); END;",
  );
  assert.throws(() => db.saveNote("111", "body"), /boom/);
  assert.equal(db.notes().length, 0);
  assert.equal(db.video("111").status, "new");
});

test("lease serializes runs and expires for crash recovery", () => {
  const time = clock();
  const db = ledger(time);
  const first = db.acquireLease("run-a", 20);
  assert.equal(first.acquired, true);
  assert.match(db.acquireLease("run-b", 20).reason, /held by run-a/);
  time.advance(21 * 60_000);
  const takeover = db.acquireLease("run-b", 20);
  assert.equal(takeover.acquired, true);
  assert.equal(takeover.tookOver, true);
  assert.equal(db.lastRuns(5).find((run) => run.id === first.runId).outcome, "abandoned");
  assert.equal(db.releaseLease("run-a").released, false);
  assert.equal(
    db.releaseLease("run-b", { outcome: "no-browser", detail: "Chrome closed" }).released,
    true,
  );
  assert.equal(db.lastRuns(1)[0].outcome, "no-browser");
  assert.equal(db.currentLease(), null);
});

test("Retry-After blocks the next lease until it passes", () => {
  const time = clock();
  const db = ledger(time);
  db.acquireLease("a", 20);
  db.releaseLease("a", { outcome: "rate-limited", retryAfterSeconds: 600 });
  assert.match(db.acquireLease("b", 20).reason, /rate limited until/);
  time.advance(601_000);
  assert.equal(db.acquireLease("b", 20).acquired, true);
});

test("evidence with frames is stored and counted", () => {
  const db = ledger();
  db.publishScan(scan(["111"]));
  db.addEvidence("111", {
    kind: "transcript",
    source: "whisper",
    body: "[00:00] hi",
    frames: [{ atSeconds: 0, image: Buffer.from([1, 2]) }],
  });
  assert.equal(db.evidenceFor("111")[0].frame_count, 1);
  assert.deepEqual([...db.framesFor("111")[0].image], [1, 2]);
  assert.equal(db.fallbacksSince("2000-01-01"), 1);
  assert.throws(() => db.addEvidence("999", { kind: "caption", body: "x" }), /unknown video/);
});

test("attempts count once per video per run; a new run counts again; the cap still stops at 3", () => {
  const db = ledger();
  db.publishScan(scan(["1", "2", "3"]));
  const first = db.acquireLease("h", 20).runId;
  assert.deepEqual(
    db.claimNext(2, first).map((row) => [row.video_id, row.attempts]),
    [
      ["1", 1],
      ["2", 1],
    ],
  );
  assert.deepEqual(
    db.claimNext(2, first).map((row) => [row.video_id, row.attempts]),
    [["3", 1]],
  );
  assert.deepEqual(db.claimNext(2, first), []);
  assert.equal(db.video("1").attempts, 1);
  assert.deepEqual(
    db.currentClaims(first).map((row) => row.video_id),
    ["1", "2", "3"],
  );
  db.mark("2", "unavailable", "gone");
  assert.deepEqual(
    db.currentClaims(first).map((row) => row.video_id),
    ["1", "3"],
  );
  for (let run = 2; run <= ATTEMPT_CAP; run += 1) {
    db.releaseLease("h");
    const id = db.acquireLease("h", 20).runId;
    assert.equal(db.claimNext(10, id).length, 2);
  }
  assert.equal(db.video("1").attempts, ATTEMPT_CAP);
  db.releaseLease("h");
  assert.deepEqual(db.claimNext(10, db.acquireLease("h", 20).runId), []);
});

test("currentClaims is read-only", () => {
  const db = ledger();
  db.publishScan(scan(["1"]));
  const run = db.acquireLease("h", 20).runId;
  db.claimNext(1, run);
  db.currentClaims(run);
  db.currentClaims(run);
  assert.equal(db.video("1").attempts, 1);
});
