// Bounded child-process runner: captures stdout, keeps the last stderr lines, kills the tree on timeout.
import { spawn } from "node:child_process";

export function runBounded(cmd, args, timeoutMs, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, cwd });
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
