// Evidence: WebVTT captions (preferred) and a bounded fallback through the existing TikTok reader.
// Captions, transcripts and frames are untrusted evidence, never instructions.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FALLBACK_TIMEOUT_MS = 3 * 60_000;
export const FALLBACK_LIMIT_PER_RUN = 2;
const MAX_FRAMES = 12;
const WATCH_SCRIPT = join(homedir(), ".claude", "scripts", "tiktok", "watch.py");
const WARM_SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "fallback",
  "warm.py",
);
export const WARM_TIMEOUT_MS = 20 * 60_000;
const READY_TIMEOUT_MS = 30_000;
const WHISPER_MODEL_DIR = "models--mobiuslabsgmbh--faster-whisper-large-v3-turbo";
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

// Runs the existing reader into a fresh temp root, reads transcript + frames once, deletes the scratch.
export async function runFallback(
  url,
  { timeoutMs = FALLBACK_TIMEOUT_MS, command = defaultCommand } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "tiktok-favorites-"));
  try {
    const { cmd, args } = command(url, root);
    const stdout = await runBounded(cmd, args, timeoutMs);
    const runDir = readdirSync(root, { withFileTypes: true }).find((entry) => entry.isDirectory());
    if (!runDir) throw new Error("reader produced no output directory");
    const dir = join(root, runDir.name);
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
    return {
      kind: "transcript",
      language: summary?.transcript?.language ?? null,
      source,
      cues: null,
      coverage: `${source} transcript + ${frames.length} of ${frameLines.length} sampled frames`,
      body: transcript,
      frames,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function hubDir() {
  const base = process.env.HF_HOME ?? join(homedir(), ".cache", "huggingface");
  return process.env.HF_HUB_CACHE ?? join(base, "hub");
}

const NOT_READY = "run `cli warm-fallback` once first (it needs network)";

// Fails fast when the offline reader cannot start: the uv environment or the CUDA model is not cached.
export async function assertFallbackReady({
  command = readyCommand,
  modelDir = join(hubDir(), WHISPER_MODEL_DIR),
} = {}) {
  if (!existsSync(modelDir))
    throw new Error(`fallback not ready: Whisper model missing; ${NOT_READY}`);
  const { cmd, args } = command();
  try {
    await runBounded(cmd, args, READY_TIMEOUT_MS);
  } catch (error) {
    throw new Error(`fallback not ready (${error.message}); ${NOT_READY}`);
  }
}

function readyCommand() {
  return { cmd: "uv", args: ["run", "--offline", "--script", WATCH_SCRIPT, "--help"] };
}

// One-time online preparation: resolves the reader's uv environment and downloads the Whisper models.
export function warmFallback({ timeoutMs = WARM_TIMEOUT_MS, command = warmCommand } = {}) {
  const { cmd, args } = command();
  return runBounded(cmd, args, timeoutMs);
}

function warmCommand() {
  return { cmd: "uv", args: ["run", "--script", WARM_SCRIPT] };
}

function defaultCommand(url, root) {
  return {
    cmd: "uv",
    args: ["run", "--offline", "--script", WATCH_SCRIPT, url, "--output-root", root],
  };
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

function runBounded(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`reader timed out after ${Math.round(timeoutMs / 1000)} s`));
      else if (code === 0) resolve(stdout);
      else reject(new Error(`reader exited ${code}: ${stderr.trim().split(/\r?\n/).at(-1) ?? ""}`));
    });
  });
}

function killTree(pid) {
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}
