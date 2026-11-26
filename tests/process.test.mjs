import assert from "node:assert/strict";
import { test } from "node:test";
import { runBounded } from "../src/process.mjs";

test("runBounded returns stdout and reports the last stderr line on failure", async () => {
  assert.equal(
    await runBounded(process.execPath, ["-e", "process.stdout.write('hi')"], 10_000),
    "hi",
  );
  await assert.rejects(
    runBounded(
      process.execPath,
      ["-e", "console.error('ERROR: private'); process.exit(1)"],
      10_000,
    ),
    /exited 1: ERROR: private/,
  );
});

test("runBounded times out and kills a hung child", async () => {
  const started = Date.now();
  await assert.rejects(
    runBounded(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], 300),
    /timed out/,
  );
  assert.ok(Date.now() - started < 10_000);
});
