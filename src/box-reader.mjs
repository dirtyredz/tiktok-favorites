// Transport to the captionless-fallback reader on box (yt-dlp + ffmpeg + faster-whisper over `ssh box`).
// Whisper never runs on this machine. Cookies are never sent: the reader fetches public posts only.
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { runBounded } from "./process.mjs";

export const ANU_HOST = process.env.TIKTOK_ANU_HOST || "box";
const REMOTE_DIR = "G:/tiktok-favorites-ci";
const REMOTE_READ = `${REMOTE_DIR}/read.ps1`;
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "LogLevel=ERROR"];
const SAFE_URL = /^https:\/\/[A-Za-z0-9./_?=&%@~+-]+$/;
const FETCH_TIMEOUT_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 30_000;
const CHECK_TIMEOUT_MS = 60_000;

export const readCommand = (tail) => `powershell -NoProfile -File ${REMOTE_READ} ${tail}`;

// The one transport. `run(cmd, args, timeoutMs, { cwd })` is injectable so tests need no ssh.
//   readVideo(url, { root, timeoutMs }) -> { summary, dir }: runs the reader on box, copies the run into
//     `root` and always removes the remote run; `dir` holds transcript.txt, frames.txt and the frame images.
//   check() / warm(timeoutMs): readiness and the one-time model download, both on box.
export function createAnuReader(host = ANU_HOST, run = runBounded) {
  const remote = (tail, timeoutMs) =>
    run("ssh", [...SSH_OPTIONS, host, readCommand(tail)], timeoutMs);
  return {
    async readVideo(url, { root, timeoutMs }) {
      if (!SAFE_URL.test(url)) throw new Error("refusing to send an unsafe URL to box");
      const runId = `tf-${randomBytes(6).toString("hex")}`;
      try {
        const stdout = await remote(`-Url '${url}' -RunId ${runId}`, timeoutMs);
        // cwd-relative copy: Git's scp reads a Windows drive path like C: as a host name.
        await run(
          "scp",
          [...SSH_OPTIONS, "-r", `${host}:${REMOTE_DIR}/runs/${runId}`, "."],
          FETCH_TIMEOUT_MS,
          {
            cwd: root,
          },
        );
        const runRoot = join(root, runId);
        const sub = readdirSync(runRoot, { withFileTypes: true }).find((entry) =>
          entry.isDirectory(),
        );
        if (!sub) throw new Error("reader produced no output directory");
        return { summary: lastJsonLine(stdout), dir: join(runRoot, sub.name) };
      } finally {
        await remote(`-Cleanup ${runId}`, CLEANUP_TIMEOUT_MS).catch(() => {});
      }
    },
    check: () => remote("-Check", CHECK_TIMEOUT_MS),
    warm: (timeoutMs) => remote("-Warm", timeoutMs),
  };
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
