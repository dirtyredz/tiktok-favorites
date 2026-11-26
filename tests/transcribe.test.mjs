import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { transcribeUrl } from "../src/transcribe.mjs";

const outRoot = mkdtempSync(join(tmpdir(), "tf-transcribe-test-"));
// runFallback scratch goes under this process-local temp so parallel test files never see it.
for (const name of ["TMP", "TEMP", "TMPDIR"]) process.env[name] = outRoot;
after(() => rmSync(outRoot, { recursive: true, force: true }));

const fakeReader = ({ check, readVideo } = {}) => ({
  check: check ?? (async () => {}),
  readVideo:
    readVideo ??
    (async (url, { root }) => {
      const dir = join(root, "tf-1", "run");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "transcript.txt"), "[00:00] hello\n");
      writeFileSync(join(dir, "f_0.jpg"), Buffer.from([1]));
      writeFileSync(join(dir, "f_2.jpg"), Buffer.from([2]));
      writeFileSync(join(dir, "frames.txt"), "0.000s\tf_0.jpg\n2.500s\tf_2.jpg\n");
      return {
        summary: { transcript: { source: "whisper", language: "en", device: "cuda" } },
        dir,
      };
    }),
});

test("writes frames to a transcribe temp dir and returns the exact stdout block", async () => {
  const url = "https://www.tiktok.com/@a/video/1";
  const { dir, text } = await transcribeUrl(url, { reader: fakeReader(), outRoot });
  assert.match(dir, /tiktok-favorites-transcribe-/);
  const lines = text.split("\n");
  assert.deepEqual(lines.slice(0, 6), [
    `DIR: ${dir}`,
    "SOURCE: whisper",
    "LANGUAGE: en",
    "COVERAGE: whisper (cuda, on box) transcript + 2 of 2 sampled frames",
    "TRANSCRIPT:",
    "[00:00] hello",
  ]);
  assert.equal(lines[6], "FRAMES:");
  assert.deepEqual(lines.slice(7), [
    `0\t${join(dir, "f_0.jpg")}`,
    `2.5\t${join(dir, "f_2.5.jpg")}`,
  ]);
  assert.equal(readFileSync(join(dir, "f_2.5.jpg"))[0], 2);
});

test("a not-ready or failing box removes the temp dir and throws", async () => {
  const before = readdirSync(outRoot).length;
  const check = async () => Promise.reject(new Error("ssh down"));
  await assert.rejects(
    transcribeUrl("https://www.tiktok.com/@a/video/1", { reader: fakeReader({ check }), outRoot }),
    /not ready on box/,
  );
  const readVideo = async () => Promise.reject(new Error("refusing to send an unsafe URL to box"));
  await assert.rejects(
    transcribeUrl("x", { reader: fakeReader({ readVideo }), outRoot }),
    /unsafe/,
  );
  assert.equal(readdirSync(outRoot).length, before);
  assert.equal(existsSync(outRoot), true);
});
