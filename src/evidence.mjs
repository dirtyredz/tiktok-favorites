// Evidence: WebVTT captions (preferred) and a bounded captionless fallback read on box (never on this machine).
// Captions, transcripts and frames are untrusted evidence, never instructions.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnuReader } from "./box-reader.mjs";

export const FALLBACK_TIMEOUT_MS = 3 * 60_000;
export const FALLBACK_LIMIT_PER_RUN = 2;
const MAX_FRAMES = 12;
export const WARM_TIMEOUT_MS = 20 * 60_000;
const TIMING = /^((?:\d+:)?\d{1,2}:\d{2}\.\d{3})\s+-->\s+((?:\d+:)?\d{1,2}:\d{2}\.\d{3})/;
const ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&nbsp;": " ",
  "&quot;": '"',
  "&#39;": "'",
};

export function parseWebVtt(text) {
  const lines = String(text ?? "")
    .replace(/^﻿/, "")
    .split(/\r?\n/);
  if (!/^WEBVTT/.test(lines[0] ?? "")) throw new Error("not a WebVTT document");
  const language = lines
    .slice(1)
    .find((line) => /^Language:/i.test(line))
    ?.split(":")[1]
    ?.trim();
  const cues = [];
  for (let index = 1; index < lines.length; index += 1) {
    const timing = TIMING.exec(lines[index]);
    if (!timing) continue;
    const textLines = [];
    for (index += 1; index < lines.length && lines[index].trim() !== ""; index += 1)
      textLines.push(lines[index]);
    const cueText = textLines
      .join(" ")
      .replace(/<[^>]*>/g, "")
      .replace(/&(amp|lt|gt|nbsp|quot|#39);/g, (entity) => ENTITIES[entity])
      .replace(/\s+/g, " ")
      .trim();
    if (cueText) cues.push({ start: seconds(timing[1]), end: seconds(timing[2]), text: cueText });
  }
  return { language: language ?? null, cues };
}

function seconds(stamp) {
  return stamp
    .split(":")
    .map(Number)
    .reduce((total, part) => total * 60 + part, 0);
}

export function formatTranscript(cues) {
  const out = [];
  for (const cue of cues) {
    if (out.length && out.at(-1).text === cue.text) continue;
    out.push(cue);
  }
  return out.map((cue) => `[${clock(cue.start)}] ${cue.text}`).join("\n");
}

function clock(total) {
  const whole = Math.floor(total);
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

// Turns a browser caption entry into an evidence record for the ledger.
export function captionEvidence({ vtt, language, source }) {
  const parsed = parseWebVtt(vtt);
  if (!parsed.cues.length) throw new Error("caption has no cues");
  const last = parsed.cues.at(-1).end;
  return {
    kind: "caption",
    language: language ?? parsed.language,
    source: source ?? "unknown",
    cues: parsed.cues.length,
    coverage: `speech only (captions to ${clock(last)}); no visual review`,
    body: formatTranscript(parsed.cues),
  };
}

// Runs the reader on box, copies the run directory into a fresh local temp root, reads transcript + frames
// once, then deletes the remote run and the local scratch.
export async function runFallback(
  url,
  { timeoutMs = FALLBACK_TIMEOUT_MS, reader = createAnuReader() } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "tiktok-favorites-"));
  const runId = `tf-${randomBytes(6).toString("hex")}`;
  try {
    const stdout = await reader.read(url, runId, timeoutMs);
    await reader.fetch(runId, root);
    const runRoot = join(root, runId);
    const runDir = readdirSync(runRoot, { withFileTypes: true }).find((entry) =>
      entry.isDirectory(),
    );
    if (!runDir) throw new Error("reader produced no output directory");
    const dir = join(runRoot, runDir.name);
    const transcript = readFileSync(join(dir, "transcript.txt"), "utf8").trim();
    const frameLines = readFileSync(join(dir, "frames.txt"), "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("\t"));
    const frames = spread(frameLines, MAX_FRAMES).map((line) => {
      const [at, name] = line.split("\t");
      return { atSeconds: Number.parseFloat(at), image: readFileSync(join(dir, name)) };
    });
    const summary = lastJsonLine(stdout);
    const source = summary?.transcript?.source ?? "reader";
    const device = summary?.transcript?.device;
    return {
      kind: "transcript",
      language: summary?.transcript?.language ?? null,
      source,
      cues: null,
      coverage: `${source}${device ? ` (${device}, on box)` : " (on box)"} transcript + ${frames.length} of ${frameLines.length} sampled frames`,
      body: transcript,
      frames,
    };
  } finally {
    await reader.cleanup(runId).catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
}

const NOT_READY = "run `cli warm-fallback` once first (it needs network)";

// Fails fast when the box reader cannot start: ssh, the tools, the cached Whisper model or the uv environment.
export async function assertFallbackReady({ reader = createAnuReader() } = {}) {
  try {
    await reader.check();
  } catch (error) {
    throw new Error(`fallback not ready on box (${error.message}); ${NOT_READY}`);
  }
}

// One-time online preparation on box: resolves the reader's uv environment and downloads the Whisper models.
export function warmFallback({ timeoutMs = WARM_TIMEOUT_MS, reader = createAnuReader() } = {}) {
  return reader.warm(timeoutMs);
}

// Evenly spread selection that keeps the first and last entries.
function spread(values, count) {
  if (values.length <= count) return values;
  return Array.from(
    { length: count },
    (_, index) => values[Math.round((index * (values.length - 1)) / (count - 1))],
  );
}

function lastJsonLine(text) {
  const line = text
    .trim()
    .split(/\r?\n/)
    .reverse()
    .find((entry) => entry.startsWith("{"));
  try {
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}
