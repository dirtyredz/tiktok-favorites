// Page-context readers for the signed-in TikTok tab. Every function here is self-contained (no closures
// over module scope) so `snippet()` can serialize them into one javascript_tool expression.
// Cookies never leave Chrome: listing uses the page's own session; only allowlisted fields and caption
// text leave the page, by a top-level form POST to the local one-shot receiver (`cli receive`).
// TikTok's CSP blocks fetch() to 127.0.0.1 and the extension blocks returning signed URLs, so the
// navigation POST is the transport; the tool result is only a short summary.

export async function listCollection({ collectionId, paceMs = 1000, maxPages = 20, fetchImpl }) {
  const doFetch = fetchImpl ?? ((url, init) => fetch(url, init));
  const pages = [];
  const seenCursors = new Set();
  const raw = [];
  let cursor = "0";
  let complete = false;
  let reason = null;
  let retryAfter = null;
  for (let page = 0; page < maxPages; page += 1) {
    if (seenCursors.has(cursor)) {
      reason = `repeated cursor ${cursor}`;
      break;
    }
    seenCursors.add(cursor);
    if (page > 0) await new Promise((resolve) => setTimeout(resolve, paceMs));
    const params = new URLSearchParams({
      aid: "1988",
      collectionId: String(collectionId),
      count: "30",
      cursor,
      sourceType: "113",
      device_platform: "web_pc",
    });
    let body;
    try {
      const response = await doFetch(`/api/collection/item_list/?${params}`, {
        credentials: "include",
      });
      if (response.status === 429) {
        retryAfter = Number(response.headers.get("retry-after")) || null;
        reason = "rate limited";
        break;
      }
      if (!response.ok) {
        reason = `http ${response.status}`;
        break;
      }
      body = await response.json();
    } catch (error) {
      reason = `fetch failed: ${error}`;
      break;
    }
    if (!body || body.statusCode !== 0 || !Array.isArray(body.itemList ?? [])) {
      reason = `bad response statusCode=${body?.statusCode}`;
      break;
    }
    const list = body.itemList ?? [];
    pages.push({
      cursor,
      nextCursor: String(body.cursor),
      count: list.length,
      hasMore: !!body.hasMore,
    });
    raw.push(...list);
    if (!body.hasMore) {
      complete = true;
      break;
    }
    cursor = String(body.cursor);
  }
  if (!complete && !reason) reason = `stopped after ${maxPages} pages`;
  const subtitles = {};
  const items = [];
  for (const item of raw) {
    if (!item || !/^\d+$/.test(String(item.id))) continue;
    const infos = item.video?.subtitleInfos ?? [];
    const info =
      infos.find(
        (entry) => /^en/i.test(entry.LanguageCodeName ?? "") && entry.Format === "webvtt",
      ) ?? infos.find((entry) => entry.Format === "webvtt");
    if (info)
      subtitles[item.id] = { url: info.Url, language: info.LanguageCodeName, source: info.Source };
    items.push({
      id: String(item.id),
      author: item.author?.uniqueId ?? null,
      authorName: item.author?.nickname ?? null,
      caption: typeof item.desc === "string" ? item.desc.slice(0, 2000) : null,
      postedAt: Number.isFinite(item.createTime) ? item.createTime : null,
      duration: item.video?.duration ?? null,
      hasSubtitles: !!info,
    });
  }
  return {
    scan: { collectionId: String(collectionId), complete, reason, retryAfter, pages, items },
    subtitles,
  };
}

// Wanted IDs first, then the rest in collection order, skipping finished or already-captioned items.
export function chooseCaptionTargets({ items, subtitles, skip = [], want = [], maxCaptions }) {
  const skipped = new Set(skip.map(String));
  const order = [...want.map(String), ...items.map((item) => item.id)];
  const chosen = [];
  for (const id of order) {
    if (chosen.length >= maxCaptions) break;
    if (skipped.has(id) || chosen.includes(id) || !subtitles[id]) continue;
    chosen.push(id);
  }
  return chosen.map((id) => ({ id, ...subtitles[id] }));
}

// Captions fetched in the page with credentials omitted (verified working in the spike).
export async function fetchCaptions({ targets, paceMs = 300, fetchImpl }) {
  const doFetch = fetchImpl ?? ((url, init) => fetch(url, init));
  const out = [];
  for (const target of targets) {
    try {
      const response = await doFetch(target.url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      out.push(
        response.ok
          ? {
              id: target.id,
              vtt: await response.text(),
              language: target.language,
              source: target.source,
            }
          : { id: target.id, vtt: null, error: `http ${response.status}` },
      );
    } catch (error) {
      out.push({ id: target.id, vtt: null, error: String(error) });
    }
    await new Promise((resolve) => setTimeout(resolve, paceMs));
  }
  return out;
}

export async function collectAndSend(args, deps = {}) {
  const { collectionId, endpoint, skip, want, maxCaptions, paceMs } = args;
  const { scan, subtitles } = await listCollection({
    collectionId,
    paceMs,
    fetchImpl: deps.fetchImpl,
  });
  const targets = scan.complete
    ? chooseCaptionTargets({ items: scan.items, subtitles, skip, want, maxCaptions })
    : [];
  const captions = await fetchCaptions({ targets, fetchImpl: deps.fetchImpl });
  const payload = JSON.stringify({ scan, captions });
  const submit =
    deps.submit ??
    ((url, value) => {
      const form = document.createElement("form");
      form.method = "POST";
      form.action = url;
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "payload";
      field.value = value;
      form.appendChild(field);
      document.body.appendChild(form);
      setTimeout(() => form.submit(), 100);
    });
  submit(endpoint, payload);
  return {
    complete: scan.complete,
    reason: scan.reason,
    items: scan.items.length,
    captions: captions.filter((entry) => entry.vtt).length,
    captionErrors: captions.filter((entry) => !entry.vtt).length,
    bytes: payload.length,
  };
}

// The javascript_tool expression the lead pastes into its own TikTok tab.
export function snippet(args) {
  const parts = [listCollection, chooseCaptionTargets, fetchCaptions, collectAndSend].map(String);
  return `${parts.join("\n")}\nJSON.stringify(await collectAndSend(${JSON.stringify(args)}))`;
}
