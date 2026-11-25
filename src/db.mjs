// SQLite ledger: the only authoritative project state. Video IDs are TEXT (beyond JS integer precision).
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 2;
export const ATTEMPT_CAP = 3;
export const STATUSES = ["new", "distilled", "failed", "unavailable", "skipped"];
const SUSPICIOUS_SHRINK = 0.5;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS videos (
  video_id TEXT PRIMARY KEY CHECK (video_id <> '' AND video_id NOT GLOB '*[^0-9]*'),
  author TEXT, author_name TEXT, caption TEXT, posted_at INTEGER, duration INTEGER,
  has_subtitles INTEGER, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, scan_position INTEGER,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','distilled','failed','unavailable','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, distilled_at TEXT, note_path TEXT
);
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(video_id),
  kind TEXT NOT NULL CHECK (kind IN ('caption','transcript')), language TEXT, source TEXT,
  retrieved_at TEXT NOT NULL, cues INTEGER, coverage TEXT, body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS frames (
  evidence_id INTEGER NOT NULL REFERENCES evidence(id) ON DELETE CASCADE, idx INTEGER NOT NULL,
  at_seconds REAL, image BLOB NOT NULL, PRIMARY KEY (evidence_id, idx)
);
CREATE TABLE IF NOT EXISTS notes (
  video_id TEXT PRIMARY KEY REFERENCES videos(video_id), body TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('scan','review')), holder TEXT,
  started_at TEXT NOT NULL, finished_at TEXT, outcome TEXT, detail TEXT,
  items_seen INTEGER, items_new INTEGER, pages TEXT
);
CREATE TABLE IF NOT EXISTS claims (
  run_id INTEGER NOT NULL REFERENCES runs(id), video_id TEXT NOT NULL REFERENCES videos(video_id),
  PRIMARY KEY (run_id, video_id)
);
CREATE TABLE IF NOT EXISTS categories (
  video_id TEXT NOT NULL REFERENCES videos(video_id),
  category TEXT NOT NULL CHECK (category IN ('reminder','harness','build-idea','learn')),
  is_primary INTEGER NOT NULL CHECK (is_primary IN (0,1)),
  why TEXT NOT NULL CHECK (trim(why) <> ''),
  action TEXT,
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (video_id, category),
  CHECK (category NOT IN ('harness','build-idea') OR trim(COALESCE(action, '')) <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS categories_one_primary ON categories(video_id) WHERE is_primary = 1;
CREATE TABLE IF NOT EXISTS lease (
  id INTEGER PRIMARY KEY CHECK (id = 1), holder TEXT NOT NULL, run_id INTEGER REFERENCES runs(id),
  acquired_at TEXT NOT NULL, expires_at TEXT NOT NULL
);`;

export function openDb(path, { now = () => new Date() } = {}) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (version > SCHEMA_VERSION) {
    throw new Error(`database schema v${version} is newer than this code (v${SCHEMA_VERSION})`);
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  const ledger = new Ledger(db, now);
  return ledger;
}

class Ledger {
  constructor(db, now) {
    this.db = db;
    this.now = now;
  }

  stamp() {
    return this.now().toISOString();
  }

  close() {
    this.db.close();
  }

  transaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  requireCollection() {
    if (!this.getSetting("collection_id") || !this.getSetting("collection_url")) {
      throw new Error("Configure a collection with init --collection-url URL");
    }
  }

  getSetting(key) {
    return this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;
  }

  setSetting(key, value) {
    this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, String(value));
  }

  video(id) {
    return this.db.prepare("SELECT * FROM videos WHERE video_id = ?").get(String(id)) ?? null;
  }

  // Validates a complete browser scan and publishes it in one transaction. An incomplete, empty or
  // suspiciously shrunken scan is recorded as a rejected run and changes no video state.
  publishScan(scan) {
    this.requireCollection();
    const startedAt = this.stamp();
    const items = Array.isArray(scan?.items) ? scan.items : [];
    const pages = summarizePages(scan?.pages);
    const reject = (detail) => {
      this.recordRun({
        kind: "scan",
        startedAt,
        outcome: "rejected",
        detail,
        itemsSeen: items.length,
        pages,
      });
      return { published: false, reason: detail, seen: items.length, new: 0 };
    };
    if (String(scan?.collectionId ?? "") !== this.getSetting("collection_id")) {
      return reject(`collection mismatch: ${scan?.collectionId}`);
    }
    if (scan.complete !== true) return reject(`incomplete scan: ${scan.reason ?? "unknown"}`);
    const unique = new Map();
    for (const item of items) {
      const id = String(item?.id ?? "");
      if (!/^\d+$/.test(id)) return reject(`malformed item id: ${id.slice(0, 40)}`);
      if (!unique.has(id)) unique.set(id, item);
    }
    const known = this.db
      .prepare("SELECT COUNT(*) AS n FROM videos WHERE scan_position IS NOT NULL")
      .get().n;
    if (unique.size === 0 && known > 0) return reject("empty scan while the ledger holds videos");
    if (known >= 10 && unique.size < known * SUSPICIOUS_SHRINK) {
      return reject(`suspicious shrink: ${unique.size} items vs ${known} last scan`);
    }
    return this.transaction(() => {
      this.db.prepare("UPDATE videos SET scan_position = NULL").run();
      const upsert = this.db.prepare(`
        INSERT INTO videos (video_id, author, author_name, caption, posted_at, duration, has_subtitles,
                            first_seen_at, last_seen_at, scan_position)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET author = excluded.author, author_name = excluded.author_name,
          caption = excluded.caption, posted_at = excluded.posted_at, duration = excluded.duration,
          has_subtitles = excluded.has_subtitles, last_seen_at = excluded.last_seen_at,
          scan_position = excluded.scan_position`);
      let fresh = 0;
      let position = 0;
      for (const [id, item] of unique) {
        if (!this.video(id)) fresh += 1;
        upsert.run(
          id,
          textOrNull(item.author),
          textOrNull(item.authorName),
          textOrNull(item.caption),
          intOrNull(item.postedAt),
          intOrNull(item.duration),
          item.hasSubtitles ? 1 : 0,
          startedAt,
          startedAt,
          position,
        );
        position += 1;
      }
      this.setSetting("last_complete_scan_at", startedAt);
      this.recordRun({
        kind: "scan",
        startedAt,
        outcome: "published",
        detail: null,
        itemsSeen: unique.size,
        itemsNew: fresh,
        pages,
      });
      return { published: true, reason: null, seen: unique.size, new: fresh };
    });
  }

  recordRun({ kind, startedAt, outcome, detail, itemsSeen = null, itemsNew = null, pages = null }) {
    this.db
      .prepare(
        `INSERT INTO runs (kind, started_at, finished_at, outcome, detail, items_seen, items_new, pages)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(kind, startedAt, this.stamp(), outcome, detail, itemsSeen, itemsNew, pages);
  }

  // IDs that need no caption from the browser: finished, capped or already holding caption evidence.
  captionSkipIds() {
    return this.db
      .prepare(
        `SELECT video_id FROM videos
         WHERE status IN ('distilled','unavailable','skipped') OR attempts >= ?
            OR EXISTS (SELECT 1 FROM evidence e WHERE e.video_id = videos.video_id)`,
      )
      .all(ATTEMPT_CAP)
      .map((row) => row.video_id);
  }

  // `exceptClaimedIn` hides videos already handed out in that run (currentClaims serves those).
  eligible(limit, exceptClaimedIn = null) {
    return this.db
      .prepare(
        `SELECT * FROM videos WHERE status IN ('new','failed') AND attempts < ?
           AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.run_id = ? AND c.video_id = videos.video_id)
         ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, scan_position IS NULL, scan_position, first_seen_at
         LIMIT ?`,
      )
      .all(ATTEMPT_CAP, exceptClaimedIn ?? -1, limit);
  }

  // Selects the next work and counts an attempt for each: processing begins when work is handed out.
  // With a run id a video is counted once per run and never handed out twice by `next` in that run.
  claimNext(limit, runId = null) {
    return this.transaction(() => {
      const rows = this.eligible(limit, runId);
      const bump = this.db.prepare("UPDATE videos SET attempts = attempts + 1 WHERE video_id = ?");
      const claim = this.db.prepare(
        "INSERT OR IGNORE INTO claims (run_id, video_id) VALUES (?, ?)",
      );
      for (const row of rows) {
        bump.run(row.video_id);
        if (runId !== null) claim.run(runId, row.video_id);
      }
      return rows.map((row) => ({
        ...row,
        attempts: row.attempts + 1,
        evidence: this.evidenceFor(row.video_id),
      }));
    });
  }

  // Read-only: this run's claimed videos that are still unfinished, with their current evidence.
  currentClaims(runId) {
    return this.db
      .prepare(
        `SELECT v.* FROM claims c JOIN videos v USING (video_id)
         WHERE c.run_id = ? AND v.status IN ('new','failed') ORDER BY c.rowid`,
      )
      .all(runId)
      .map((row) => ({ ...row, evidence: this.evidenceFor(row.video_id) }));
  }

  addEvidence(
    videoId,
    { kind, language = null, source = null, cues = null, coverage = null, body, frames = [] },
  ) {
    if (!this.video(videoId)) throw new Error(`unknown video ${videoId}`);
    return this.transaction(() => {
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO evidence (video_id, kind, language, source, retrieved_at, cues, coverage, body)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(String(videoId), kind, language, source, this.stamp(), cues, coverage, body);
      const frame = this.db.prepare(
        "INSERT INTO frames (evidence_id, idx, at_seconds, image) VALUES (?, ?, ?, ?)",
      );
      frames.forEach((entry, idx) =>
        frame.run(lastInsertRowid, idx, entry.atSeconds ?? null, entry.image),
      );
      return Number(lastInsertRowid);
    });
  }

  evidenceFor(videoId) {
    return this.db
      .prepare(
        `SELECT e.id, e.kind, e.language, e.source, e.retrieved_at, e.cues, e.coverage, e.body,
                (SELECT COUNT(*) FROM frames f WHERE f.evidence_id = e.id) AS frame_count
         FROM evidence e WHERE e.video_id = ? ORDER BY e.id`,
      )
      .all(String(videoId));
  }

  framesFor(videoId) {
    return this.db
      .prepare(
        `SELECT f.idx, f.at_seconds, f.image FROM frames f JOIN evidence e ON e.id = f.evidence_id
         WHERE e.video_id = ? ORDER BY e.id, f.idx`,
      )
      .all(String(videoId));
  }

  fallbacksSince(since) {
    return this.db
      .prepare("SELECT COUNT(*) AS n FROM evidence WHERE kind = 'transcript' AND retrieved_at >= ?")
      .get(since).n;
  }

  // The note and the `distilled` transition commit together; a distilled video is never redistilled.
  saveNote(videoId, body) {
    const id = String(videoId);
    if (!body || !body.trim()) throw new Error("note body is empty");
    return this.transaction(() => {
      const row = this.video(id);
      if (!row) throw new Error(`unknown video ${id}`);
      if (row.status === "distilled") throw new Error(`video ${id} is already distilled`);
      const at = this.stamp();
      this.db
        .prepare("INSERT INTO notes (video_id, body, created_at) VALUES (?, ?, ?)")
        .run(id, body, at);
      this.db
        .prepare(
          `UPDATE videos SET status = 'distilled', distilled_at = ?, note_path = ?, last_error = NULL
           WHERE video_id = ?`,
        )
        .run(at, `notes/${id}.md`, id);
      return `notes/${id}.md`;
    });
  }

  mark(videoId, status, error = null) {
    if (!STATUSES.includes(status) || status === "distilled") {
      throw new Error(
        `mark accepts ${STATUSES.filter((s) => s !== "distilled").join("/")}; use save-note`,
      );
    }
    const row = this.video(videoId);
    if (!row) throw new Error(`unknown video ${videoId}`);
    if (row.status === "distilled")
      throw new Error(`video ${videoId} is distilled; its status is final`);
    this.db
      .prepare("UPDATE videos SET status = ?, last_error = ? WHERE video_id = ?")
      .run(status, error, row.video_id);
  }

  notes() {
    return this.db
      .prepare(
        `SELECT v.*, n.body, n.created_at AS note_created_at FROM notes n JOIN videos v USING (video_id)
         ORDER BY v.scan_position IS NULL, v.scan_position, v.first_seen_at`,
      )
      .all();
  }

  latestNotes(limit) {
    return this.notes().slice(0, limit);
  }

  noteFor(videoId) {
    return this.notes().find((row) => row.video_id === String(videoId)) ?? null;
  }

  counts() {
    const rows = this.db.prepare("SELECT status, COUNT(*) AS n FROM videos GROUP BY status").all();
    const exhausted = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM videos WHERE status IN ('new','failed') AND attempts >= ?",
      )
      .get(ATTEMPT_CAP).n;
    const uncategorized = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM videos v WHERE v.status = 'distilled'
         AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.video_id = v.video_id AND c.is_primary = 1)`,
      )
      .get().n;
    return {
      ...Object.fromEntries(rows.map((row) => [row.status, row.n])),
      exhausted,
      uncategorized,
    };
  }

  lastRuns(limit = 5) {
    return this.db.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT ?").all(limit);
  }

  // One expiring lease serializes runs; an expired lease is taken over (crash recovery).
  acquireLease(holder, ttlMinutes) {
    return this.transaction(() => {
      const at = this.now();
      const notBefore = this.getSetting("not_before");
      if (notBefore && at.toISOString() < notBefore)
        return { acquired: false, reason: `rate limited until ${notBefore}` };
      const current = this.db.prepare("SELECT * FROM lease WHERE id = 1").get();
      if (current && current.expires_at > at.toISOString() && current.holder !== holder) {
        return { acquired: false, reason: `held by ${current.holder} until ${current.expires_at}` };
      }
      const expires = new Date(at.getTime() + ttlMinutes * 60_000).toISOString();
      const { lastInsertRowid } = this.db
        .prepare("INSERT INTO runs (kind, holder, started_at) VALUES ('review', ?, ?)")
        .run(holder, at.toISOString());
      if (current?.run_id) {
        this.db
          .prepare(
            "UPDATE runs SET finished_at = ?, outcome = 'abandoned' WHERE id = ? AND finished_at IS NULL",
          )
          .run(at.toISOString(), current.run_id);
      }
      this.db
        .prepare(
          `INSERT INTO lease (id, holder, run_id, acquired_at, expires_at) VALUES (1, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET holder = excluded.holder, run_id = excluded.run_id,
             acquired_at = excluded.acquired_at, expires_at = excluded.expires_at`,
        )
        .run(holder, lastInsertRowid, at.toISOString(), expires);
      return {
        acquired: true,
        runId: Number(lastInsertRowid),
        expiresAt: expires,
        tookOver: !!current,
      };
    });
  }

  currentLease() {
    return this.db.prepare("SELECT * FROM lease WHERE id = 1").get() ?? null;
  }

  releaseLease(holder, { outcome = "ok", detail = null, retryAfterSeconds = null } = {}) {
    return this.transaction(() => {
      const current = this.db.prepare("SELECT * FROM lease WHERE id = 1").get();
      if (!current || current.holder !== holder)
        return { released: false, reason: "not the lease holder" };
      const at = this.now();
      this.db
        .prepare("UPDATE runs SET finished_at = ?, outcome = ?, detail = ? WHERE id = ?")
        .run(at.toISOString(), outcome, detail, current.run_id);
      if (retryAfterSeconds) {
        this.setSetting(
          "not_before",
          new Date(at.getTime() + retryAfterSeconds * 1000).toISOString(),
        );
      }
      this.db.prepare("DELETE FROM lease WHERE id = 1").run();
      return { released: true };
    });
  }
}

function summarizePages(pages) {
  if (!Array.isArray(pages)) return null;
  return pages.map((page) => `${page.cursor}>${page.nextCursor}:${page.count}`).join(",");
}

function textOrNull(value) {
  return typeof value === "string" ? value : null;
}

function intOrNull(value) {
  return Number.isFinite(value) ? Math.trunc(value) : null;
}
