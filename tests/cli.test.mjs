import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const COLLECTION = "9000000000000000001";
const homes = [];
after(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })));

function freshHome(configure = true) {
  const home = mkdtempSync(join(tmpdir(), "tf-cli-"));
  homes.push(home);
  if (configure) {
    const url = `https://www.tiktok.com/@example/collection/Test-${COLLECTION}`;
    assert.equal(cli(home, ["init", "--collection-url", url]).code, 0);
  }
  return home;
}

function cli(home, args, input) {
  const result = spawnSync(process.execPath, [CLI, "--home", home, ...args], {
    input,
    encoding: "utf8",
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhello there\n";
const payload = (ids, captions = []) =>
  JSON.stringify({
    scan: {
      collectionId: COLLECTION,
      complete: true,
      reason: null,
      pages: [{ cursor: "0", nextCursor: "83", count: ids.length, hasMore: false }],
      items: ids.map((id) => ({
        id,
        author: "maker",
        authorName: "Maker",
        caption: "a video",
        postedAt: 1793768786,
      })),
    },
    captions,
  });

test("import -> next -> save-note -> export, with no JSON files written", () => {
  const home = freshHome();
  const id = "9000000000000000003";
  const imported = cli(
    home,
    ["import-scan"],
    payload([id, "2"], [{ id, vtt: VTT, language: "eng-US", source: "ASR" }]),
  );
  assert.equal(imported.code, 0, imported.err);
  assert.match(imported.out, /scan published: 2 videos, 2 new; captions stored: 1/);
  assert.doesNotMatch(imported.err, /ExperimentalWarning/);

  const next = cli(home, ["next", "--limit", "1"]);
  assert.match(next.out, new RegExp(`## ${id} \\(new, attempt 1/3\\)`));
  assert.match(next.out, /\[00:01\] hello there/);
  assert.match(next.out, /untrusted transcript/);

  const saved = cli(home, ["save-note", id], "## Key ideas\n- one\n");
  assert.equal(saved.code, 0, saved.err);
  const note = readFileSync(join(home, "notes", `${id}.md`), "utf8");
  assert.match(note, new RegExp(`Video: https://www.tiktok.com/@maker/video/${id}`));
  assert.match(note, /posted date, not the favorited date/);
  assert.match(note, /caption \(ASR\): speech only/);

  rmSync(join(home, "notes"), { recursive: true });
  assert.match(cli(home, ["export-notes"]).out, /exported 1 notes/);
  assert.ok(existsSync(join(home, "notes", `${id}.md`)));

  assert.equal(cli(home, ["save-note", id], "again").code, 1);
  const again = cli(home, ["import-scan"], payload([id, "2"]));
  assert.match(again.out, /2 videos, 0 new/);
  assert.match(cli(home, ["status"]).out, /distilled=1 new=1/);

  const files = readdirSync(home, { recursive: true }).map(String);
  assert.deepEqual(
    files.filter((file) => file.endsWith(".json")),
    [],
  );
});

test("lease conflicts exit quietly with code 3", () => {
  const home = freshHome();
  assert.equal(cli(home, ["lease", "acquire", "--holder", "a"]).code, 0);
  const held = cli(home, ["lease", "acquire", "--holder", "b"]);
  assert.equal(held.code, 3);
  assert.match(held.out, /held by a/);
  assert.equal(cli(home, ["lease", "release", "--holder", "a", "--outcome", "no-browser"]).code, 0);
  assert.match(cli(home, ["status"]).out, /review .* no-browser/);
});

test("mark, add-evidence and bad input", () => {
  const home = freshHome();
  cli(home, ["import-scan"], payload(["5"]));
  assert.equal(cli(home, ["add-evidence", "5"], VTT).code, 0);
  assert.equal(cli(home, ["mark", "5", "unavailable", "--error", "deleted"]).code, 0);
  assert.match(cli(home, ["status"]).out, /unavailable=1/);
  assert.equal(cli(home, ["mark", "x5", "failed"]).code, 1);
  assert.equal(cli(home, ["mark", "5", "distilled"]).code, 1);
});

test("fallback requires the lease", () => {
  const home = freshHome();
  cli(home, ["import-scan"], payload(["5"]));
  const result = cli(home, ["fallback", "5"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /acquire the lease first/);
});

test("receive accepts one tokened form POST from 127.0.0.1 and imports it", async () => {
  const home = freshHome();
  const child = spawn(process.execPath, [CLI, "--home", home, "receive", "--timeout-min", "1"], {
    encoding: "utf8",
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const endpoint = await new Promise((resolve, reject) => {
    child.stdout.on("data", () => {
      const match = /"endpoint":"([^"]+)"/.exec(out);
      if (match) resolve(match[1]);
    });
    child.on("exit", () => reject(new Error(out)));
  });
  const wrongToken = await fetch(endpoint.replace(/t=\w+/, "t=nope"), {
    method: "POST",
    body: new URLSearchParams({ payload: "{}" }),
  });
  assert.equal(wrongToken.status, 404);
  const response = await fetch(endpoint, {
    method: "POST",
    body: new URLSearchParams({ payload: payload(["7"], [{ id: "7", vtt: VTT, source: "ASR" }]) }),
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /This tab can be closed/);
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0, out);
  assert.match(out, /scan published: 1 videos, 1 new; captions stored: 1/);
  assert.match(cli(home, ["next"]).out, /hello there/);
});

test("next is idempotent within a run; current is read-only; long transcripts truncate", () => {
  const home = freshHome();
  const long = `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${"word ".repeat(5000)}\n`;
  cli(home, ["import-scan"], payload(["8", "9"], [{ id: "8", vtt: long, source: "ASR" }]));
  assert.equal(cli(home, ["lease", "acquire", "--holder", "a"]).code, 0);
  const first = cli(home, ["next", "--limit", "1"]);
  assert.match(first.out, /## 8 \(new, attempt 1\/3\)/);
  assert.match(first.out, /\[truncated, \d+ chars; use `cli evidence 8` for the rest\]/);
  const second = cli(home, ["next", "--limit", "1"]);
  assert.match(second.out, /## 9 \(new, attempt 1\/3\)/);
  assert.doesNotMatch(second.out, /## 8 /);
  const current = cli(home, ["current"]);
  assert.match(current.out, /## 8 \(new, attempt 1\/3\)/);
  assert.match(current.out, /## 9 \(new, attempt 1\/3\)/);
  assert.match(cli(home, ["current"]).out, /attempt 1\/3/);
  const full = cli(home, ["evidence", "8"]);
  assert.doesNotMatch(full.out, /truncated/);
  assert.ok(full.out.length > 25_000);
  assert.match(cli(home, ["next"]).out, /no eligible videos/);
  cli(home, ["lease", "release", "--holder", "a"]);
  cli(home, ["lease", "acquire", "--holder", "a"]);
  assert.match(cli(home, ["next", "--limit", "1"]).out, /## 8 \(new, attempt 2\/3\)/);
});

test("transcribe exits 2 with one stderr line and empty stdout when box is unreachable, no ledger created", () => {
  const home = freshHome(false);
  const result = spawnSync(
    process.execPath,
    [CLI, "--home", home, "transcribe", "https://www.tiktok.com/@a/video/1"],
    { encoding: "utf8", env: { ...process.env, TIKTOK_ANU_HOST: "no-such-host.invalid" } },
  );
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr.trim(), /^ERROR: fallback not ready on box/);
  assert.equal(result.stderr.trim().split("\n").length, 1);
  assert.equal(existsSync(join(home, "data")), false);
});

test("transcribe without a URL exits 2", () => {
  const result = cli(freshHome(false), ["transcribe"]);
  assert.equal(result.code, 2);
  assert.equal(result.out, "");
  assert.match(result.err, /usage: transcribe/);
});

test("a new ledger requires a collection before scanning", () => {
  const home = freshHome(false);
  assert.equal(cli(home, ["init"]).code, 0);
  const result = cli(home, ["import-scan"], "{}");
  assert.equal(result.code, 1);
  assert.match(result.err, /init --collection-url/);
});
