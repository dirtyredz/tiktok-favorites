// One-shot local intake for the browser scan: 127.0.0.1 only on a random port, per-run random token,
// a single accepted form POST, then it closes. The payload is only JSON.parse'd in memory (never
// evaluated) and handed to onPayload; the receiver itself writes nothing to disk.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 3 * 60_000;
const MAX_TIMEOUT_MS = 10 * 60_000;

const digest = (text) => createHash("sha256").update(text).digest();
const sameToken = (given, expected) => timingSafeEqual(digest(given), digest(expected));

export function receiveOnce({ port = 0, timeoutMs = DEFAULT_TIMEOUT_MS, onPayload }) {
  const limitMs = Math.min(timeoutMs, MAX_TIMEOUT_MS);
  const token = randomBytes(24).toString("hex");
  const server = createServer();
  let settle;
  const done = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  const shutdown = () => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  };
  const timer = setTimeout(() => {
    shutdown();
    settle.reject(new Error(`no scan received within ${Math.round(limitMs / 1000)} s`));
  }, limitMs);

  server.on("request", (req, res) => {
    const reply = (status, text, headers = {}) => {
      res.writeHead(status, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        ...headers,
      });
      res.end(text);
    };
    const { port: bound } = server.address();
    if (req.headers.host !== `127.0.0.1:${bound}`) return reply(421, "wrong host");
    const url = new URL(req.url, `http://127.0.0.1:${bound}`);
    if (
      req.method !== "POST" ||
      url.pathname !== "/scan" ||
      !sameToken(url.searchParams.get("t") ?? "", token)
    ) {
      return reply(404, "not found");
    }
    if (!/^application\/x-www-form-urlencoded/.test(req.headers["content-type"] ?? "")) {
      return reply(415, "expected a form post");
    }
    const tooBig = () => reply(413, "payload too large", { connection: "close" });
    if (Number(req.headers["content-length"]) > MAX_BYTES) return tooBig();
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on("data", (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > MAX_BYTES) {
        rejected = true;
        tooBig();
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
      clearTimeout(timer);
      server.close();
      try {
        const payload = JSON.parse(
          new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("payload"),
        );
        const summary = onPayload(payload);
        reply(200, `Received. ${summary.text}\nThis tab can be closed.`, { connection: "close" });
        settle.resolve(summary);
      } catch (error) {
        reply(400, `rejected: ${error.message}`, { connection: "close" });
        settle.reject(error);
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const endpoint = `http://127.0.0.1:${server.address().port}/scan?t=${token}`;
      resolve({ endpoint, done });
    });
  });
}
