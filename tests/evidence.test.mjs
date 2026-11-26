import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAnuReader, readCommand } from "../src/box-reader.mjs";
import {
  assertFallbackReady,
  captionEvidence,
  formatTranscript,
  parseWebVtt,
  runFallback,
  warmFallback,
} from "../src/evidence.mjs";
import { runBounded } from "../src/process.mjs";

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

// A fake box transport: "read" runs a local node script that plays the remote reader.
const fakeAnu = ({ read, fetch, check = async () => {}, warm = async () => {} } = {}) => {
  const calls = [];
  return {
    calls,
    read: async (url, runId, timeoutMs) => {
      calls.push(["read", runId]);
      return read ? read(url, runId, timeoutMs) : "";
    },
    fetch: async (runId, root) => {
      calls.push(["fetch", runId]);
      await fetch?.(runId, root);
    },
    cleanup: async (runId) => void calls.push(["cleanup", runId]),
    check,
    warm,
  };
};
const writeRun = (runId, root) => {
  const dir = join(root, runId, "123-run");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "transcript.txt"), "[00:00] spoken\n");
  const lines = [];
  for (let i = 0; i < 20; i++) {
    const name = `f_${i}.jpg`;
    writeFileSync(join(dir, name), Buffer.from([i]));
    lines.push(`${i}.000s\t${name}`);
  }
  writeFileSync(join(dir, "frames.txt"), lines.join("\n") + "\n");
};
const SUMMARY = JSON.stringify({
  transcript: { source: "whisper", language: "en", device: "cuda" },
});

const scratch = () => readdirSync(tmpdir()).filter((name) => name.startsWith("tiktok-favorites-"));

test("fallback reads transcript and 12 spread frames once, then cleans box and the scratch", async () => {
  const before = scratch();
  const reader = fakeAnu({
    read: () => `/box/run
${SUMMARY}
`,
    fetch: (id, root) => writeRun(id, root),
  });
  const record = await runFallback("https://www.tiktok.com/@a/video/1", { reader });
  assert.equal(record.kind, "transcript");
  assert.equal(record.source, "whisper");
  assert.equal(record.body, "[00:00] spoken");
  assert.equal(record.frames.length, 12);
  assert.equal(record.frames[0].atSeconds, 0);
  assert.equal(record.frames.at(-1).atSeconds, 19);
  assert.equal(record.coverage, "whisper (cuda, on box) transcript + 12 of 20 sampled frames");
  assert.deepEqual(
    reader.calls.map(([step]) => step),
    ["read", "fetch", "cleanup"],
  );
  assert.deepEqual(scratch(), before);
});

test("fallback surfaces a failing remote reader and still cleans up", async () => {
  const before = scratch();
  const reader = fakeAnu({
    read: () =>
      runBounded(
        process.execPath,
        ["-e", "console.error('ERROR: private'); process.exit(1)"],
        10_000,
      ),
  });
  await assert.rejects(runFallback("u", { reader }), /exited 1: ERROR: private/);
  assert.equal(reader.calls.at(-1)[0], "cleanup");
  assert.deepEqual(scratch(), before);
});

test("fallback fails when the copied run has no output directory", async () => {
  const reader = fakeAnu({ fetch: (id, root) => mkdirSync(join(root, id)) });
  await assert.rejects(runFallback("u", { reader }), /no output directory/);
});

test("the box transport times out and kills a hung child", async () => {
  const started = Date.now();
  await assert.rejects(
    runBounded(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], 300),
    /timed out/,
  );
  assert.ok(Date.now() - started < 10_000);
});

test("the box transport refuses an unsafe URL before touching ssh", () => {
  const reader = createAnuReader("no-such-host");
  assert.throws(
    () => reader.read("https://www.tiktok.com/@a/video/1'; calc", "tf-1", 1000),
    /unsafe URL/,
  );
  assert.throws(() => reader.read("file:///etc/passwd", "tf-1", 1000), /unsafe URL/);
});

test("fallback readiness fails fast with a warm-fallback hint when box is not ready", async () => {
  await assert.rejects(
    assertFallbackReady({
      reader: fakeAnu({
        check: async () =>
          Promise.reject(new Error("reader exited 2: FAILED: Whisper model missing")),
      }),
    }),
    /not ready on box .reader exited 2: FAILED: Whisper model missing.*warm-fallback/,
  );
  await assertFallbackReady({ reader: fakeAnu() });
});

test("warmFallback runs on box and reports failure", async () => {
  await warmFallback({ reader: fakeAnu() });
  await assert.rejects(
    warmFallback({
      reader: fakeAnu({ warm: async () => Promise.reject(new Error("reader exited 3")) }),
    }),
    /exited 3/,
  );
});

test("the remote command uses a forward-slash drive path (backslashes turn into tab and CR escapes)", () => {
  assert.equal(
    readCommand("-Check"),
    "powershell -NoProfile -File G:/tiktok-favorites-ci/read.ps1 -Check",
  );
});
