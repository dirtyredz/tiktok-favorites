// Transport to the captionless-fallback reader on box (yt-dlp + ffmpeg + faster-whisper over `ssh box`).
// Whisper never runs on this machine. Cookies are never sent: the reader fetches public posts only.
import { runBounded } from "./process.mjs";

export const ANU_HOST = process.env.TIKTOK_ANU_HOST || "box";
const REMOTE_DIR = "G:/tiktok-favorites-ci";
const REMOTE_READ = "G:/tiktok-favorites-ci/read.ps1";
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "LogLevel=ERROR"];
const SAFE_URL = /^https:\/\/[A-Za-z0-9./_?=&%@~+-]+$/;
const FETCH_TIMEOUT_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 30_000;
const CHECK_TIMEOUT_MS = 60_000;

export const readCommand = (tail) => `powershell -NoProfile -File ${REMOTE_READ} ${tail}`;

function remote(host, tail, timeoutMs) {
  const command = readCommand(tail);
  return runBounded("ssh", [...SSH_OPTIONS, host, command], timeoutMs);
}

// The default transport; tests inject a fake with the same five methods.
export function createAnuReader(host = ANU_HOST) {
  return {
    read(url, runId, timeoutMs) {
      if (!SAFE_URL.test(url)) throw new Error("refusing to send an unsafe URL to box");
      return remote(host, `-Url '${url}' -RunId ${runId}`, timeoutMs);
    },
    // Copies the run directory into `root` (cwd-relative: Git's scp reads `C:\` as a host name).
    async fetch(runId, root) {
      await runBounded(
        "scp",
        [...SSH_OPTIONS, "-r", `${host}:${REMOTE_DIR}/runs/${runId}`, "."],
        FETCH_TIMEOUT_MS,
        { cwd: root },
      );
    },
    cleanup: (runId) => remote(host, `-Cleanup ${runId}`, CLEANUP_TIMEOUT_MS),
    check: () => remote(host, "-Check", CHECK_TIMEOUT_MS),
    warm: (timeoutMs) => remote(host, "-Warm", timeoutMs),
  };
}
