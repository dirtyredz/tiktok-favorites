import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertFallbackReady,
  captionEvidence,
  formatTranscript,
  parseWebVtt,
  runFallback,
  warmFallback,
} from "../src/evidence.mjs";

const VTT = `﻿WEBVTT
Language: en

NOTE produced by ASR

1
00:00:00.060 --> 00:00:02.620 align:start
Everyone on the tech side &amp; <c.yellow>friends</c>

00:00:02.621 --> 00:00:04.021
from an anthropic engineer

00:00:04.100 --> 00:00:05.000
from an anthropic engineer

01:02:03.500 --> 01:02:04.000
late
`;

test("WebVTT parsing keeps timestamps and language, strips tags and entities", () => {
  const { language, cues } = parseWebVtt(VTT);
  assert.equal(language, "en");
  assert.equal(cues.length, 4);
  assert.deepEqual(cues[0], {
    start: 0.06,
    end: 2.62,
    text: "Everyone on the tech side & friends",
  });
  assert.equal(cues[3].start, 3723.5);
  assert.equal(
    formatTranscript(cues),
    "[00:00] Everyone on the tech side & friends\n[00:02] from an anthropic engineer\n[62:03] late",
  );
});

test("short mm:ss timings parse too; non-VTT is rejected", () => {
  assert.equal(parseWebVtt("WEBVTT\n\n00:01.000 --> 00:02.000\nhi\n").cues[0].start, 1);
  assert.throws(() => parseWebVtt("<html>expired</html>"), /not a WebVTT/);
});

test("captionEvidence records source, language and speech-only coverage", () => {
  const record = captionEvidence({ vtt: VTT, language: "eng-US", source: "ASR" });
  assert.equal(record.kind, "caption");
  assert.equal(record.language, "eng-US");
  assert.equal(record.cues, 4);
  assert.match(record.coverage, /speech only.*no visual review/);
  assert.throws(() => captionEvidence({ vtt: "WEBVTT\n\n" }), /no cues/);
});

// A fake box reader exposing only the operations evidence.mjs uses.
const fakeReader = ({ readVideo, check = async () => {}, warm = async () => {} } = {}) => ({
  readVideo,
  check,
  warm,
});
const SUMMARY = { transcript: { source: "whisper", language: "en", device: "cuda" } };
const writeRun = (root) => {
  const dir = join(root, "tf-1", "123-run");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "transcript.txt"), "[00:00] spoken\n");
  const lines = [];
  for (let i = 0; i < 20; i++) {
    const name = `f_${i}.jpg`;
    writeFileSync(join(dir, name), Buffer.from([i]));
    lines.push(`${i}.000s\t${name}`);
  }
  writeFileSync(join(dir, "frames.txt"), lines.join("\n") + "\n");
  return dir;
};

const scratch = () => readdirSync(tmpdir()).filter((name) => name.startsWith("tiktok-favorites-"));

test("fallback shapes the record from 12 spread frames and deletes the scratch", async () => {
  const before = scratch();
  let received;
  const reader = fakeReader({
    readVideo: async (url, { root, timeoutMs }) => {
      received = { url, timeoutMs };
      return { summary: SUMMARY, dir: writeRun(root) };
    },
  });
  const record = await runFallback("https://www.tiktok.com/@a/video/1", { reader });
  assert.equal(received.url, "https://www.tiktok.com/@a/video/1");
  assert.equal(received.timeoutMs, 3 * 60_000);
  assert.equal(record.kind, "transcript");
  assert.equal(record.source, "whisper");
  assert.equal(record.language, "en");
  assert.equal(record.body, "[00:00] spoken");
  assert.equal(record.frames.length, 12);
  assert.equal(record.frames[0].atSeconds, 0);
  assert.equal(record.frames.at(-1).atSeconds, 19);
  assert.equal(record.coverage, "whisper (cuda, on box) transcript + 12 of 20 sampled frames");
  assert.deepEqual(scratch(), before);
});

test("fallback surfaces a failing reader and still deletes the scratch", async () => {
  const before = scratch();
  const reader = fakeReader({
    readVideo: async () => Promise.reject(new Error("reader exited 1: ERROR: private")),
  });
  await assert.rejects(runFallback("u", { reader }), /exited 1: ERROR: private/);
  assert.deepEqual(scratch(), before);
});

test("fallback readiness fails fast with a warm-fallback hint when box is not ready", async () => {
  const check = async () =>
    Promise.reject(new Error("reader exited 2: FAILED: Whisper model missing"));
  await assert.rejects(
    assertFallbackReady({ reader: fakeReader({ check }) }),
    /not ready on box .reader exited 2: FAILED: Whisper model missing.*warm-fallback/,
  );
  await assertFallbackReady({ reader: fakeReader() });
});

test("warmFallback runs on box and reports failure", async () => {
  await warmFallback({ reader: fakeReader() });
  const warm = async () => Promise.reject(new Error("reader exited 3"));
  await assert.rejects(warmFallback({ reader: fakeReader({ warm }) }), /exited 3/);
});
