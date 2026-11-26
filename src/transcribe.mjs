// One-shot transcription for external callers (hooks): read a TikTok on box, write frames to a fresh temp dir,
// return the stdout block. No ledger. The caller owns the temp dir and deletes it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnuReader } from "./box-reader.mjs";
import { assertFallbackReady, runFallback } from "./evidence.mjs";

export async function transcribeUrl(url, { reader = createAnuReader(), outRoot = tmpdir() } = {}) {
  mkdirSync(outRoot, { recursive: true });
  const dir = mkdtempSync(join(outRoot, "tiktok-favorites-transcribe-"));
  try {
    await assertFallbackReady({ reader });
    const record = await runFallback(url, { reader });
    const frameLines = record.frames.map((frame) => {
      const path = join(dir, `f_${frame.atSeconds}.jpg`);
      writeFileSync(path, frame.image);
      return `${frame.atSeconds}\t${path}`;
    });
    const text = [
      `DIR: ${dir}`,
      `SOURCE: ${record.source}`,
      `LANGUAGE: ${record.language ?? "-"}`,
      `COVERAGE: ${record.coverage}`,
      "TRANSCRIPT:",
      record.body,
      "FRAMES:",
      ...frameLines,
    ].join("\n");
    return { dir, text };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
