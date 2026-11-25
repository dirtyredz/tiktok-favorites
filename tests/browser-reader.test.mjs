import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseCaptionTargets,
  collectAndSend,
  listCollection,
  snippet,
} from "../src/browser-reader.js";

const respond = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (key) => headers[key] ?? null },
  json: async () => body,
  text: async () => body,
});

const rawItem = (id, subtitles = true) => ({
  id,
  desc: `caption ${id}`,
  createTime: 1793768786,
  author: { uniqueId: "maker", nickname: "Maker" },
  video: {
    duration: 60,
    subtitleInfos: subtitles
      ? [
          {
            Format: "webvtt",
            LanguageCodeName: "eng-US",
            Source: "ASR",
            Url: `https://cdn.example/${id}.vtt?sig=1`,
          },
        ]
      : [],
  },
  stats: { playCount: 9 },
});

// Pages keyed by request cursor; records every requested URL.
function fakeApi(pages) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith("https://cdn.example/"))
      return respond(`WEBVTT\n\n00:00.000 --> 00:01.000\n${url}\n`);
    const cursor = new URL(url, "https://www.tiktok.com").searchParams.get("cursor");
    const page = pages[cursor];
    return typeof page === "function" ? page() : respond(page);
  };
  return { calls, fetchImpl };
}

test("follows the returned cursor with the required params and stops on hasMore=false", async () => {
  const api = fakeApi({
    0: { statusCode: 0, cursor: 30, hasMore: true, itemList: [rawItem("9000000000000000003")] },
    30: { statusCode: 0, cursor: 83, hasMore: false, itemList: [rawItem("2", false)] },
  });
  const { scan, subtitles } = await listCollection({
    collectionId: "77",
    paceMs: 0,
    fetchImpl: api.fetchImpl,
  });
  assert.equal(scan.complete, true);
  assert.deepEqual(
    scan.pages.map((page) => `${page.cursor}>${page.nextCursor}`),
    ["0>30", "30>83"],
  );
  const params = new URL(api.calls[0], "https://x").searchParams;
  for (const [key, value] of Object.entries({
    aid: "1988",
    collectionId: "77",
    count: "30",
    sourceType: "113",
    device_platform: "web_pc",
  })) {
    assert.equal(params.get(key), value);
  }
  assert.equal(scan.items[0].id, "9000000000000000003");
  assert.deepEqual(Object.keys(scan.items[0]).sort(), [
    "author",
    "authorName",
    "caption",
    "duration",
    "hasSubtitles",
    "id",
    "postedAt",
  ]);
  assert.equal(scan.items[1].hasSubtitles, false);
  assert.ok(subtitles["9000000000000000003"].url);
  assert.equal(
    JSON.stringify(scan).includes("cdn.example"),
    false,
    "signed URLs never enter the scan",
  );
});

test("a repeated cursor, bad statusCode, http error or rate limit marks the scan incomplete", async () => {
  const cases = [
    [
      { 0: { statusCode: 0, cursor: 0, hasMore: true, itemList: [rawItem("1")] } },
      /repeated cursor 0/,
    ],
    [{ 0: { statusCode: 10201, itemList: [] } }, /statusCode=10201/],
    [{ 0: () => respond(null, 500) }, /http 500/],
    [{ 0: () => respond(null, 429, { "retry-after": "120" }) }, /rate limited/],
  ];
  for (const [pages, reason] of cases) {
    const { scan } = await listCollection({
      collectionId: "1",
      paceMs: 0,
      fetchImpl: fakeApi(pages).fetchImpl,
    });
    assert.equal(scan.complete, false);
    assert.match(scan.reason, reason);
  }
  const limited = await listCollection({
    collectionId: "1",
    paceMs: 0,
    fetchImpl: fakeApi({ 0: () => respond(null, 429, { "retry-after": "120" }) }).fetchImpl,
  });
  assert.equal(limited.scan.retryAfter, 120);
});

test("caption targets: wanted first, skip finished, respect the cap", () => {
  const items = ["1", "2", "3", "4"].map((id) => ({ id }));
  const subtitles = { 1: { url: "u1" }, 2: { url: "u2" }, 4: { url: "u4" } };
  const targets = chooseCaptionTargets({
    items,
    subtitles,
    skip: ["1"],
    want: ["4"],
    maxCaptions: 2,
  });
  assert.deepEqual(
    targets.map((target) => target.id),
    ["4", "2"],
  );
});

test("collectAndSend posts scan + captions once and returns only a summary", async () => {
  const api = fakeApi({
    0: { statusCode: 0, cursor: 2, hasMore: false, itemList: [rawItem("1"), rawItem("2")] },
  });
  const sent = [];
  const summary = await collectAndSend(
    {
      collectionId: "1",
      endpoint: "http://127.0.0.1:1/scan?t=x",
      skip: ["2"],
      want: [],
      maxCaptions: 5,
      paceMs: 0,
    },
    { fetchImpl: api.fetchImpl, submit: (url, value) => sent.push({ url, value }) },
  );
  assert.equal(sent.length, 1);
  const payload = JSON.parse(sent[0].value);
  assert.deepEqual(
    payload.captions.map((caption) => caption.id),
    ["1"],
  );
  assert.match(payload.captions[0].vtt, /^WEBVTT/);
  assert.deepEqual(summary, {
    complete: true,
    reason: null,
    items: 2,
    captions: 1,
    captionErrors: 0,
    bytes: sent[0].value.length,
  });
});

test("snippet is one self-contained expression", async () => {
  const code = snippet({
    collectionId: "1",
    endpoint: "e",
    skip: [],
    want: [],
    maxCaptions: 1,
    paceMs: 0,
  });
  assert.match(code, /JSON\.stringify\(await collectAndSend\(/);
  assert.doesNotMatch(code, /\bexport\b|\bimport\b/);
  // Parses as an async function body (javascript_tool supports top-level await).
  const AsyncFunction = (async () => {}).constructor;
  assert.doesNotThrow(() => new AsyncFunction(code));
});
