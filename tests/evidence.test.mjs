import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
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

const fakeReader = (script) => (url, root) => ({
  cmd: process.execPath,
  args: ["-e", script, url, root],
});
const writeOutput = `
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const dir = join(process.argv[2], "123-run");
mkdirSync(dir);
writeFileSync(join(dir, "transcript.txt"), "[00:00] spoken\\n");
const lines = [];
for (let i = 0; i < 20; i++) { const name = "f_" + i + ".jpg"; writeFileSync(join(dir, name), Buffer.from([i])); lines.push(i + ".000s\\t" + name); }
writeFileSync(join(dir, "frames.txt"), lines.join("\\n") + "\\n");
console.log(dir);
console.log(JSON.stringify({ transcript: { source: "whisper", language: "en" } }));
`;

const scratch = () => readdirSync(tmpdir()).filter((name) => name.startsWith("tiktok-favorites-"));

test("fallback reads transcript and 12 spread frames once, then deletes the scratch", async () => {
  const before = scratch();
  const record = await runFallback("https://www.tiktok.com/@a/video/1", {
    command: fakeReader(writeOutput),
  });
  assert.equal(record.kind, "transcript");
  assert.equal(record.source, "whisper");
  assert.equal(record.body, "[00:00] spoken");
  assert.equal(record.frames.length, 12);
  assert.equal(record.frames[0].atSeconds, 0);
  assert.equal(record.frames.at(-1).atSeconds, 19);
  assert.match(record.coverage, /12 of 20 sampled frames/);
  assert.deepEqual(scratch(), before);
});

test("fallback times out, kills the child and still deletes the scratch", async () => {
  const before = scratch();
  const started = Date.now();
  await assert.rejects(
    runFallback("u", { timeoutMs: 300, command: fakeReader("setTimeout(() => {}, 60000)") }),
    /timed out/,
  );
  assert.ok(Date.now() - started < 10_000);
  assert.deepEqual(scratch(), before);
});

test("fallback surfaces a failing reader", async () => {
  await assert.rejects(
    runFallback("u", { command: fakeReader("console.error('ERROR: private'); process.exit(1)") }),
    /exited 1: ERROR: private/,
  );
});

const nodeCommand = (script) => () => ({ cmd: process.execPath, args: ["-e", script] });

test("fallback readiness fails fast with a warm-fallback hint when the model is missing", async () => {
  await assert.rejects(
    assertFallbackReady({ command: nodeCommand("0"), modelDir: join(tmpdir(), "no-such-model") }),
    /Whisper model missing; run `cli warm-fallback`/,
  );
});

test("fallback readiness fails when the offline environment cannot start, passes when it can", async () => {
  await assert.rejects(
    assertFallbackReady({ command: nodeCommand("process.exit(2)"), modelDir: tmpdir() }),
    /not ready .reader exited 2.*warm-fallback/,
  );
  await assertFallbackReady({ command: nodeCommand("0"), modelDir: tmpdir() });
});

test("warmFallback runs its command and reports failure", async () => {
  await warmFallback({ command: nodeCommand("0") });
  await assert.rejects(warmFallback({ command: nodeCommand("process.exit(3)") }), /exited 3/);
});
