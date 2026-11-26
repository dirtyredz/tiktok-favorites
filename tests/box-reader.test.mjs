import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createAnuReader, readCommand } from "../src/box-reader.mjs";

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const freshRoot = () => {
  const root = mkdtempSync(join(tmpdir(), "tf-box-test-"));
  roots.push(root);
  return root;
};
const URL_OK = "https://www.tiktok.com/@a/video/1";
const SUMMARY = JSON.stringify({ transcript: { source: "whisper", language: "en" } });

// Fake ssh/scp runner: records every command; scp "copies" the run directory into its cwd.
function fakeRun({ readFails = false, scpFails = false, emptyRun = false } = {}) {
  const calls = [];
  const run = async (cmd, args, timeoutMs, { cwd } = {}) => {
    const last = args.at(-1);
    calls.push({ cmd, last, cwd, timeoutMs });
    if (cmd === "ssh" && last.includes("-Url")) {
      if (readFails) throw new Error("reader exited 1: ERROR: private");
      return `G:/run/dir\n${SUMMARY}\n`;
    }
    if (cmd === "scp") {
      if (scpFails) throw new Error("reader exited 1: scp failed");
      const runId = args.at(-2).split("/").pop();
      const dir = emptyRun ? join(cwd, runId) : join(cwd, runId, "123-run");
      mkdirSync(dir, { recursive: true });
      if (!emptyRun) writeFileSync(join(dir, "transcript.txt"), "[00:00] hi\n");
    }
    return "";
  };
  return { run, calls };
}
const steps = (calls) =>
  calls.map(({ cmd, last }) => (cmd === "scp" ? "scp" : /-(Url|Cleanup|Check|Warm)/.exec(last)[0]));

test("readVideo runs, copies the run into root, returns summary + dir, then cleans the remote run", async () => {
  const { run, calls } = fakeRun();
  const root = freshRoot();
  const reader = createAnuReader("box", run);
  const { summary, dir } = await reader.readVideo(URL_OK, { root, timeoutMs: 5000 });
  assert.equal(summary.transcript.source, "whisper");
  assert.match(dir, /tf-[0-9a-f]{12}.123-run$/);
  assert.deepEqual(steps(calls), ["-Url", "scp", "-Cleanup"]);
  assert.equal(calls[1].cwd, root);
  assert.equal(calls[0].timeoutMs, 5000);
  const runId = /-RunId (tf-[0-9a-f]{12})/.exec(calls[0].last)[1];
  assert.ok(calls[2].last.endsWith(`-Cleanup ${runId}`));
});

test("readVideo still cleans the remote run when the read, the copy or the layout fails", async () => {
  for (const [options, expected] of [
    [{ readFails: true }, ["-Url", "-Cleanup"]],
    [{ scpFails: true }, ["-Url", "scp", "-Cleanup"]],
    [{ emptyRun: true }, ["-Url", "scp", "-Cleanup"]],
  ]) {
    const { run, calls } = fakeRun(options);
    const reader = createAnuReader("box", run);
    await assert.rejects(reader.readVideo(URL_OK, { root: freshRoot(), timeoutMs: 5000 }));
    assert.deepEqual(steps(calls), expected);
  }
});

test("a failing remote cleanup never masks the result", async () => {
  const { run } = fakeRun();
  const flaky = async (cmd, args, ...rest) => {
    if (args.at(-1).includes("-Cleanup")) throw new Error("ssh gone");
    return run(cmd, args, ...rest);
  };
  const reader = createAnuReader("box", flaky);
  const { dir } = await reader.readVideo(URL_OK, { root: freshRoot(), timeoutMs: 5000 });
  assert.ok(dir);
});

test("an unsafe URL is refused before any ssh", async () => {
  const { run, calls } = fakeRun();
  const reader = createAnuReader("box", run);
  for (const url of ["https://www.tiktok.com/@a/video/1'; calc", "file:///etc/passwd"])
    await assert.rejects(
      reader.readVideo(url, { root: freshRoot(), timeoutMs: 1000 }),
      /unsafe URL/,
    );
  assert.equal(calls.length, 0);
});

test("check and warm go through ssh read.ps1", async () => {
  const { run, calls } = fakeRun();
  const reader = createAnuReader("box", run);
  await reader.check();
  await reader.warm(9000);
  assert.deepEqual(
    calls.map((call) => call.last),
    [readCommand("-Check"), readCommand("-Warm")],
  );
  assert.equal(calls[1].timeoutMs, 9000);
});

test("the remote command uses a forward-slash drive path (backslashes become tab and CR escapes)", () => {
  assert.equal(
    readCommand("-Check"),
    "powershell -NoProfile -File G:/tiktok-favorites-ci/read.ps1 -Check",
  );
});
