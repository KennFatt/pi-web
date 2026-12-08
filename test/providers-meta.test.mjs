import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSearchInput } from "../src/search.ts";
import { runMetaSearch } from "../src/providers/meta/index.ts";
import { parseMetaResponse } from "../src/providers/meta/parse.ts";
import { buildMetaRequest } from "../src/providers/meta/request.ts";

const META_MODEL = {
  id: "muse-ember-1.1",
  provider: "meta",
  api: "openai-responses",
  baseUrl: "https://api.meta.ai/v1",
};
const META_AUTH = { ok: true, apiKey: "meta-key", headers: { "x-custom": "keep" } };

function responsesPayload(output) {
  return { id: "resp_1", object: "response", status: "completed", output };
}

function messageItem(text, extra = {}) {
  return {
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text, annotations: [] }],
    ...extra,
  };
}

function searchCall(results) {
  return { type: "web_search_call", results };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

test("buildMetaRequest builds the Responses request with the active model and minimal effort", () => {
  const request = buildMetaRequest(normalizeSearchInput({ query: "latest news" }), META_MODEL, META_AUTH);
  assert.equal(request.endpoint, "https://api.meta.ai/v1/responses");
  assert.deepEqual(request.body, {
    model: "muse-ember-1.1",
    input: "latest news",
    tools: [{ type: "web_search" }],
    include: ["web_search_call.results"],
    reasoning: { effort: "minimal" },
  });
  assert.equal(request.headers.authorization, "Bearer meta-key");
  assert.equal(request.headers["content-type"], "application/json");
  assert.equal(request.headers.accept, "application/json");
  assert.equal(request.headers["x-custom"], "keep");
});

test("buildMetaRequest falls back to the Meta base URL and trims trailing slashes", () => {
  const fallback = buildMetaRequest(
    normalizeSearchInput({ query: "frost" }),
    { id: "muse-ember-1.1", provider: "meta", api: "openai-responses" },
    META_AUTH,
  );
  assert.equal(fallback.endpoint, "https://api.meta.ai/v1/responses");

  const blank = buildMetaRequest(
    normalizeSearchInput({ query: "frost" }),
    { id: "muse-ember-1.1", provider: "meta", api: "openai-responses", baseUrl: "   " },
    META_AUTH,
  );
  assert.equal(blank.endpoint, "https://api.meta.ai/v1/responses");

  const slashed = buildMetaRequest(
    normalizeSearchInput({ query: "frost" }),
    { ...META_MODEL, baseUrl: "https://api.meta.ai/v1///" },
    META_AUTH,
  );
  assert.equal(slashed.endpoint, "https://api.meta.ai/v1/responses");
});

test("buildMetaRequest replaces case-variant auth and content headers instead of duplicating them", () => {
  const request = buildMetaRequest(normalizeSearchInput({ query: "frost" }), META_MODEL, {
    ok: true,
    apiKey: "meta-key",
    headers: { Authorization: "Bearer stale", "Content-Type": "text/plain", Accept: "text/html", "X-Custom": "keep" },
  });
  const headerKeys = Object.keys(request.headers).map((key) => key.toLowerCase());
  assert.equal(headerKeys.filter((key) => key === "authorization").length, 1);
  assert.equal(headerKeys.filter((key) => key === "content-type").length, 1);
  assert.equal(headerKeys.filter((key) => key === "accept").length, 1);
  assert.equal(request.headers.authorization, "Bearer meta-key");
  assert.equal(request.headers["X-Custom"], "keep");
});

test("parseMetaResponse merges search calls, dedupes by URL, and slices to maxResults", () => {
  const parsed = parseMetaResponse(
    responsesPayload([
      searchCall([
        { title: "A", url: "https://example.com/a", snippet: " Alpha " },
        { title: "B", url: "https://example.com/b", snippet: "" },
      ]),
      messageItem("Answer."),
      searchCall([
        { title: "A duplicate", url: "https://example.com/a", snippet: "dup" },
        { title: "", url: "https://example.com/c", snippet: "Gamma" },
        { title: "D", url: "https://example.com/d", snippet: "" },
      ]),
    ]),
    3,
  );
  assert.deepEqual(parsed.results, [
    { rank: 1, title: "A", url: "https://example.com/a", snippet: "Alpha" },
    { rank: 2, title: "B", url: "https://example.com/b", snippet: "" },
    { rank: 3, title: "https://example.com/c", url: "https://example.com/c", snippet: "Gamma" },
  ]);
  assert.equal(parsed.answer, "Answer.");
});

test("parseMetaResponse skips blank-URL and malformed results", () => {
  const parsed = parseMetaResponse(
    responsesPayload([
      searchCall([
        { title: "Blank", url: "   ", snippet: "x" },
        { title: "Missing url", snippet: "x" },
        "not-a-record",
        { title: "A", url: "https://example.com/a", snippet: "" },
      ]),
      messageItem("Answer."),
    ]),
    8,
  );
  assert.deepEqual(parsed.results, [{ rank: 1, title: "A", url: "https://example.com/a", snippet: "" }]);
});

test("parseMetaResponse excludes commentary messages and uses the last final message", () => {
  const parsed = parseMetaResponse(
    responsesPayload([
      messageItem("I'll search for that.", { phase: "commentary" }),
      searchCall([{ title: "A", url: "https://example.com/a", snippet: "" }]),
      messageItem("First final."),
      messageItem("Final answer."),
    ]),
    8,
  );
  assert.equal(parsed.answer, "Final answer.");
  assert.equal(parsed.results.length, 1);
});

test("parseMetaResponse joins output_text blocks", () => {
  const parsed = parseMetaResponse(
    responsesPayload([
      {
        type: "message",
        content: [
          { type: "output_text", text: "Hello ", annotations: [] },
          { type: "output_text", text: "world.", annotations: [] },
          { type: "reasoning", text: "ignored" },
        ],
      },
      searchCall([{ title: "A", url: "https://example.com/a", snippet: "" }]),
    ]),
    8,
  );
  assert.equal(parsed.answer, "Hello world.");
});

test("parseMetaResponse falls back to url_citation annotations when search results are absent", () => {
  const parsed = parseMetaResponse(
    responsesPayload([
      {
        type: "message",
        content: [{
          type: "output_text",
          text: "Answer.",
          annotations: [
            { type: "url_citation", url: "https://example.com/a", title: "A", start_index: 0, end_index: 2 },
            { type: "url_citation", url: "https://example.com/a", title: "A again", start_index: 0, end_index: 2 },
            { type: "url_citation", url: "https://example.com/b", start_index: 3, end_index: 4 },
          ],
        }],
      },
    ]),
    8,
  );
  assert.deepEqual(parsed.results, [
    { rank: 1, title: "A", url: "https://example.com/a", snippet: "" },
    { rank: 2, title: "https://example.com/b", url: "https://example.com/b", snippet: "" },
  ]);
  assert.equal(parsed.answer, "Answer.");
});

test("parseMetaResponse returns the unsourced answer when the model skipped searching", () => {
  const parsed = parseMetaResponse(responsesPayload([messageItem("Four.")]), 8);
  assert.deepEqual(parsed, { answer: "Four.", results: [] });
});

test("parseMetaResponse returns no answer when there is no final message text", () => {
  const parsed = parseMetaResponse(
    responsesPayload([
      messageItem("I'll search.", { phase: "commentary" }),
      searchCall([{ title: "A", url: "https://example.com/a", snippet: "" }]),
    ]),
    8,
  );
  assert.deepEqual(parsed, {
    results: [{ rank: 1, title: "A", url: "https://example.com/a", snippet: "" }],
  });
});

test("parseMetaResponse rejects unexpected payloads", () => {
  assert.throws(() => parseMetaResponse({ error: "nope" }, 8), /unexpected response body/);
  assert.throws(() => parseMetaResponse(null, 8), /unexpected response body/);
  assert.throws(() => parseMetaResponse({ output: "nope" }, 8), /unexpected response body/);
});

test("runMetaSearch maps a Responses response without calling the network for ddgr", async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.meta.ai/v1/responses");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "muse-ember-1.1");
    assert.deepEqual(body.reasoning, { effort: "minimal" });
    return jsonResponse(responsesPayload([
      messageItem("I'll search for frost.", { phase: "commentary" }),
      searchCall([{ title: "A", url: "https://example.com/a", snippet: "" }]),
      messageItem("Answer."),
    ]));
  };
  const details = await runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
    fetchImpl,
    activeModel: META_MODEL,
    modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } },
  });
  assert.equal(details.provider, "meta");
  assert.equal(details.endpoint, "https://api.meta.ai/v1/responses");
  assert.equal(details.results.length, 1);
  assert.equal(details.answer, "Answer.");
});

test("runMetaSearch returns an unsourced answer when the model skipped searching", async () => {
  const details = await runMetaSearch(normalizeSearchInput({ query: "2 + 2" }), undefined, {
    fetchImpl: async () => jsonResponse(responsesPayload([messageItem("Four.")])),
    activeModel: META_MODEL,
    modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } },
  });
  assert.equal(details.provider, "meta");
  assert.equal(details.answer, "Four.");
  assert.deepEqual(details.results, []);
});

test("runMetaSearch reports a missing credential with the provider hint", async () => {
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
      activeModel: META_MODEL,
      modelRegistry: { async getApiKeyAndHeaders() { return { ok: false, error: "no auth" }; } },
    }),
    /meta search requires credentials for meta.*META_API_KEY/,
  );
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
      activeModel: META_MODEL,
      modelRegistry: { async getApiKeyAndHeaders() { return { ok: true, apiKey: "" }; } },
    }),
    /meta search requires credentials for meta.*\/login/,
  );
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, { activeModel: META_MODEL }),
    /meta search requires credentials for meta/,
  );
});

test("runMetaSearch reports HTTP error hints", async () => {
  const cases = [
    [401, /check credentials for meta/],
    [429, /rate limit or quota exceeded.*PI_WEB_SEARCH_PROVIDER/],
    [400, /request rejected \(unsupported model or effort\).*PI_WEB_SEARCH_PROVIDER/],
    [500, /server error, retry later/],
  ];
  for (const [status, pattern] of cases) {
    await assert.rejects(
      () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
        fetchImpl: async () => jsonResponse({ error: { message: "boom" } }, status),
        activeModel: META_MODEL,
        modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } },
      }),
      new RegExp(`HTTP ${status}\\).*boom.*${pattern.source}`),
    );
  }
});

test("runMetaSearch reports a timeout", async () => {
  const fetchImpl = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost", timeoutMs: 5 }), undefined, {
      fetchImpl,
      activeModel: META_MODEL,
      modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } },
    }),
    /meta search timed out after 5ms/,
  );
});

test("runMetaSearch rethrows a caller abort instead of wrapping it", async () => {
  const controller = new AbortController();
  controller.abort();
  const fetchImpl = (_url, init) => {
    if (init.signal.aborted) return Promise.reject(new DOMException("aborted", "AbortError"));
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    });
  };
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), controller.signal, {
      fetchImpl,
      activeModel: META_MODEL,
      modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } },
    }),
    (error) => error.name === "AbortError",
  );
});

test("runMetaSearch rejects an incomplete or non-Responses active model", async () => {
  const deps = { modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } } };
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, { ...deps, activeModel: { id: "muse-ember-1.1" } }),
    /meta search requires an active meta model/,
  );
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
      ...deps,
      activeModel: { id: "muse-ember-1.1", provider: "meta", api: "openai-completions" },
    }),
    /meta search requires an active meta model/,
  );
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
      ...deps,
      activeModel: { id: "gpt-5", provider: "openai", api: "openai-responses" },
    }),
    /meta search requires an active meta model/,
  );
});

test("runMetaSearch reports an unreadable response body", async () => {
  await assert.rejects(
    () => runMetaSearch(normalizeSearchInput({ query: "frost" }), undefined, {
      fetchImpl: async () => new Response("not json", { status: 200 }),
      activeModel: META_MODEL,
      modelRegistry: { async getApiKeyAndHeaders() { return META_AUTH; } },
    }),
    /unreadable response body/,
  );
});
