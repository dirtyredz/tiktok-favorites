// One-shot local intake for the browser scan: 127.0.0.1 only, random token, a single accepted form POST,
// then it closes. The payload is processed in memory and never written to disk.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const MAX_BYTES = 16 * 1024 * 1024;

export function receiveOnce({ port = 0, timeoutMs = 10 * 60_000, onPayload }) {
  const token = randomBytes(24).toString("hex");
  const server = createServer();
  let settle;
  const done = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  const timer = setTimeout(() => {
    server.close();
    settle.reject(new Error(`no scan received within ${Math.round(timeoutMs / 1000)} s`));
  }, timeoutMs);

  server.on("request", (req, res) => {
    const reply = (status, text) => {
      res.writeHead(status, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(text);
    };
    const { port: bound } = server.address();
    if (req.headers.host !== `127.0.0.1:${bound}`) return reply(421, "wrong host");
    if (req.method !== "POST" || req.url !== `/scan?t=${token}`) return reply(404, "not found");
    if (!/^application\/x-www-form-urlencoded/.test(req.headers["content-type"] ?? "")) {
      return reply(415, "expected a form post");
    }
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) req.destroy();
      else chunks.push(chunk);
    });
    req.on("end", () => {
      clearTimeout(timer);
      server.close();
      try {
        const payload = JSON.parse(
          new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("payload"),
        );
        const summary = onPayload(payload);
        reply(200, `Received. ${summary.text}\nThis tab can be closed.`);
        settle.resolve(summary);
      } catch (error) {
        reply(400, `rejected: ${error.message}`);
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
