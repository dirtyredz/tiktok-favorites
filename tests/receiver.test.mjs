import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { receiveOnce } from "../src/receiver.mjs";

function post(
  endpoint,
  { body = "", token, host, type = "application/x-www-form-urlencoded" } = {},
) {
  const url = new URL(endpoint);
  if (token !== undefined) url.searchParams.set("t", token);
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        agent: false,
        headers: {
          "content-type": type,
          "content-length": Buffer.byteLength(body),
          ...(host && { host }),
        },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const form = (value) => new URLSearchParams({ payload: JSON.stringify(value) }).toString();
const accept = (payload) => ({ text: `ok ${JSON.stringify(payload)}`, payload });
const token = (endpoint) => new URL(endpoint).searchParams.get("t");

test("wrong token is 404 and the server still accepts the right POST", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  assert.equal((await post(endpoint, { token: "nope", body: form({ a: 1 }) })).status, 404);
  assert.equal((await post(endpoint, { token: "", body: form({ a: 1 }) })).status, 404);
  assert.equal((await post(endpoint, { body: form({ a: 1 }) })).status, 200);
  assert.deepEqual((await done).payload, { a: 1 });
});

test("token is 48 hex chars and the endpoint is loopback", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  done.catch(() => {});
  assert.match(token(endpoint), /^[0-9a-f]{48}$/);
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+\/scan\?t=/);
  await post(endpoint, { body: form({}) });
});

test("oversize body is 413 and the server is still usable", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  const big = "payload=" + "x".repeat(5 * 1024 * 1024);
  const result = await post(endpoint, { body: big }).catch((error) => ({ status: error.code }));
  assert.ok([413, "ECONNRESET", "EPIPE"].includes(result.status), String(result.status));
  assert.equal((await post(endpoint, { body: form({ ok: true }) })).status, 200);
  assert.deepEqual((await done).payload, { ok: true });
});

test("wrong Host header is 421", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  assert.equal((await post(endpoint, { host: "evil.example", body: form({}) })).status, 421);
  assert.equal((await post(endpoint, { body: form({}) })).status, 200);
  await done;
});

test("a non-form content type is 415", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  assert.equal((await post(endpoint, { type: "text/plain", body: "x" })).status, 415);
  await post(endpoint, { body: form({}) });
  await done;
});

test("after one accepted POST the port refuses new connections", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  assert.equal((await post(endpoint, { body: form({ n: 1 }) })).status, 200);
  await done;
  await assert.rejects(post(endpoint, { body: form({ n: 2 }) }), { code: "ECONNREFUSED" });
});

test("timeout closes the server and rejects done", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 50, onPayload: accept });
  await assert.rejects(done, /no scan received/);
  await assert.rejects(post(endpoint, { body: form({}) }), { code: "ECONNREFUSED" });
});

test("JS-like payload strings are just data", async () => {
  globalThis.__pwned = false;
  const evil = { a: "globalThis.__pwned = true", b: "require('fs').rmSync('x')", c: "${1+1}" };
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  await post(endpoint, { body: form(evil) });
  assert.deepEqual((await done).payload, evil);
  assert.equal(globalThis.__pwned, false);
});

test("malformed payload is rejected and the server closes", async () => {
  const { endpoint, done } = await receiveOnce({ timeoutMs: 5000, onPayload: accept });
  const rejection = assert.rejects(done);
  assert.equal((await post(endpoint, { body: "payload=%7Bnot-json" })).status, 400);
  await rejection;
});
