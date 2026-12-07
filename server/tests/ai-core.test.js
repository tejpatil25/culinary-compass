// Tests for the AI endpoint with a fake Gemini. Run: node --test server/tests/ai-core.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../ai-core.js");
const vercel = require("../../api/ai.js");
const netlify = require("../../netlify/functions/ai.js");

const ENV = { GEMINI_API_KEY: "secret-key" };
const PNG = Buffer.from("fake image bytes").toString("base64");

function fakeGemini(text, status) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: (status || 200) < 400, status: status || 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
  };
  fn.calls = calls;
  return fn;
}
const post = (body, extra) => Object.assign({ method: "POST", headers: { host: "site.test" }, body, ip: "1.2.3.4" }, extra || {});

test.beforeEach(() => core.resetRateLimit());

test("GET reports whether the key is set", async () => {
  assert.deepEqual((await core.handleAI({ method: "GET" }, ENV)).body, { ready: true });
  assert.deepEqual((await core.handleAI({ method: "GET" }, {})).body, { ready: false });
});

test("no key gives a clear 503, never a crash", async () => {
  const out = await core.handleAI(post({ task: "scan", image: { mimeType: "image/png", data: PNG } }), {});
  assert.equal(out.status, 503);
  assert.equal(out.body.error, "not_configured");
});

test("photo scan sends the key as a header and returns clean names", async () => {
  const fetch = fakeGemini('["Tomatoes", "paneer", "bell pepper", "paneer", "1 kg rice!!"]');
  const out = await core.handleAI(post({ task: "scan", image: { mimeType: "image/png", data: PNG } }), ENV, { fetch });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, ["tomatoes", "paneer", "bell pepper", "kg rice"]);
  const call = fetch.calls[0];
  assert.match(call.url, /\/models\/gemini-flash-latest:generateContent$/);
  assert.equal(call.init.headers["x-goog-api-key"], "secret-key");
  assert.ok(!call.url.includes("secret-key"));
  assert.equal(call.body.contents[0].parts[1].inline_data.mime_type, "image/png");
  assert.equal(call.body.generationConfig.responseMimeType, "application/json");
});

test("model and API base can be changed with environment variables", async () => {
  const fetch = fakeGemini("[]");
  await core.handleAI(post({ task: "scan", image: { mimeType: "image/jpeg", data: PNG } }),
    { GEMINI_API_KEY: "k", GEMINI_MODEL: "gemini-3.8-flash", GEMINI_API_BASE: "http://127.0.0.1:9/v1beta/" }, { fetch });
  assert.equal(fetch.calls[0].url, "http://127.0.0.1:9/v1beta/models/gemini-3.8-flash:generateContent");
});

test("bad images and unknown tasks are rejected before calling Gemini", async () => {
  const fetch = fakeGemini("[]");
  const cases = [
    { task: "scan", image: { mimeType: "image/gif", data: PNG } },
    { task: "scan", image: { mimeType: "image/png", data: "not base64 <script>" } },
    { task: "scan", image: { mimeType: "image/png", data: "A".repeat(4000001) } },
    { task: "chat", prompt: "write me an essay" },
    { task: "simplify", recipe: { name: "Dal", steps: [] } },
  ];
  for (const c of cases) {
    const out = await core.handleAI(post(c), ENV, { fetch });
    assert.ok(out.status === 400 || out.status === 413, JSON.stringify(c).slice(0, 60));
  }
  assert.equal(fetch.calls.length, 0);
});

test("swaps and simplify build fixed prompts from recipe data", async () => {
  const fetch = fakeGemini("lemon: 1 tsp vinegar");
  const out = await core.handleAI(post({ task: "swaps", recipe: { name: "Paneer Tikka", cuisine: "Indian", ingredients: ["paneer", "curd"] }, missing: ["lemon"], diet: "Vegetarian" }), ENV, { fetch });
  assert.equal(out.status, 200);
  assert.equal(out.body.text, "lemon: 1 tsp vinegar");
  const prompt = fetch.calls[0].body.contents[0].parts[0].text;
  assert.ok(prompt.includes("Paneer Tikka") && prompt.includes("lemon") && prompt.includes("Vegetarian"));
  const out2 = await core.handleAI(post({ task: "simplify", recipe: { name: "Dal", steps: ["Boil dal.", "Temper."] } }), ENV, { fetch });
  assert.equal(out2.status, 200);
  assert.ok(fetch.calls[1].body.contents[0].parts[0].text.includes("1. Boil dal."));
});

test("requests from another website are refused", async () => {
  const out = await core.handleAI(post({ task: "simplify", recipe: { name: "Dal", steps: ["a"] } }, { headers: { host: "site.test", origin: "https://evil.example" } }), ENV, { fetch: fakeGemini("x") });
  assert.equal(out.status, 403);
  const ok = await core.handleAI(post({ task: "simplify", recipe: { name: "Dal", steps: ["a"] } }, { headers: { host: "site.test", origin: "https://site.test" } }), ENV, { fetch: fakeGemini("x") });
  assert.equal(ok.status, 200);
});

test("each visitor is rate limited", async () => {
  const fetch = fakeGemini("x");
  const body = { task: "simplify", recipe: { name: "Dal", steps: ["a"] } };
  let last;
  for (let i = 0; i < 60; i++) last = await core.handleAI(post(body), ENV, { fetch, now: () => 1000 });
  assert.equal(last.status, 200);
  last = await core.handleAI(post(body), ENV, { fetch, now: () => 1000 });
  assert.equal(last.status, 429);
  const other = await core.handleAI(post(body, { ip: "5.6.7.8" }), ENV, { fetch, now: () => 1000 });
  assert.equal(other.status, 200);
});

test("Gemini errors and timeouts become friendly messages", async () => {
  const body = { task: "simplify", recipe: { name: "Dal", steps: ["a"] } };
  const fast = { sleep: async () => {} };
  assert.equal((await core.handleAI(post(body), ENV, Object.assign({ fetch: fakeGemini("x", 429) }, fast))).status, 429);
  assert.equal((await core.handleAI(post(body), ENV, Object.assign({ fetch: fakeGemini("x", 500) }, fast))).status, 502);
  assert.equal((await core.handleAI(post(body), ENV, { fetch: fakeGemini("") })).status, 502);
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  const out = await core.handleAI(post(body), ENV, { fetch: hang, timeoutMs: 30 });
  assert.equal(out.status, 504);
  assert.ok(!JSON.stringify(out.body).includes("secret-key"));
});

test("Vercel and Netlify adapters pass requests through", async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  let status, sent;
  await vercel({ method: "GET", headers: {}, socket: {} }, { setHeader() {}, set statusCode(v) { status = v; }, end(b) { sent = b; } });
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(sent), { ready: false });
  const res = await netlify.handler({ httpMethod: "POST", headers: { Host: "site.test" }, body: '{"task":"scan"}' });
  assert.equal(res.statusCode, 503);
  if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
});

/** A fake Gemini that answers each call from a list of [status, payload] steps. */
function scripted(steps) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), key: init.headers["x-goog-api-key"] });
    const [status, payload] = steps[Math.min(calls.length - 1, steps.length - 1)];
    const json = status < 400 ? { candidates: [{ content: { parts: [{ text: payload }] } }] } : { error: payload };
    return { ok: status < 400, status, json: async () => json };
  };
  fn.calls = calls;
  return fn;
}
const scan = { task: "scan", image: { mimeType: "image/jpeg", data: "aGVsbG8=" } };

test("a retired or renamed model falls back to the next one", async () => {
  core.resetRateLimit();
  const fetch = scripted([[404, { code: 404, status: "NOT_FOUND", message: "models/gemini-flash-latest is not found for API version v1beta" }], [200, '["onion"]']]);
  const out = await core.handleAI(post(scan), ENV, { fetch, sleep: async () => {} });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, ["onion"]);
  assert.match(fetch.calls[1].url, new RegExp(core.FALLBACK_MODELS[1] + ":generateContent$"));
});

test("an unsupported answer format is retried as plain text", async () => {
  core.resetRateLimit();
  const fetch = scripted([[400, { code: 400, status: "INVALID_ARGUMENT", message: "Invalid JSON payload received. Unknown name \"responseSchema\" at 'generation_config'" }], [200, "Tomatoes, onion\nPaneer"]]);
  const out = await core.handleAI(post(scan), ENV, { fetch, sleep: async () => {} });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, ["tomatoes", "onion", "paneer"]);
  assert.ok(fetch.calls[0].body.generationConfig && !fetch.calls[1].body.generationConfig);
});

test("an invalid key is reported clearly, without the key", async () => {
  core.resetRateLimit();
  const fetch = scripted([[400, { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] }]]);
  const out = await core.handleAI(post(scan), ENV, { fetch, sleep: async () => {} });
  assert.equal(out.status, 502);
  assert.equal(out.body.error, "key");
  assert.match(out.body.detail, /API_KEY_INVALID/);
  assert.ok(!JSON.stringify(out.body).includes(ENV.GEMINI_API_KEY));
  assert.equal(fetch.calls.length, 1);
});

test("a busy or overloaded model hands over to the next one", async () => {
  core.resetRateLimit();
  const waits = [];
  const fetch = scripted([[503, { code: 503, status: "UNAVAILABLE", message: "The model is overloaded." }], [429, { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota" }], [200, '["lemon"]']]);
  const out = await core.handleAI(post(scan), ENV, { fetch, sleep: async (ms) => { waits.push(ms); } });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, ["lemon"]);
  // a busy model is not waited on: the next model is asked straight away
  assert.equal(waits.length, 0);
  assert.equal(new Set(fetch.calls.map((c) => c.url)).size, 3);
});

test("a model that hangs is skipped in favour of the next one", async () => {
  core.resetRateLimit();
  let n = 0;
  const fetch = (url, init) => {
    n++;
    if (n === 1) return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '["kiwi"]' }] } }] }) });
  };
  const out = await core.handleAI(post(scan), ENV, { fetch, timeoutMs: 40, sleep: async () => {} });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, ["kiwi"]);
  assert.equal(n, 2);
});

test("requests ask for a quick answer, and drop that setting if a model rejects it", async () => {
  core.resetRateLimit();
  const fetch = scripted([[400, { code: 400, status: "INVALID_ARGUMENT", message: "Invalid JSON payload received. Unknown name \"thinkingLevel\" at 'generation_config.thinking_config'" }], [200, '["apple"]']]);
  const out = await core.handleAI(post(scan), ENV, { fetch, sleep: async () => {} });
  assert.equal(out.status, 200);
  assert.equal(fetch.calls[0].body.generationConfig.thinkingConfig.thinkingLevel, "low");
  assert.ok(!fetch.calls[1].body.generationConfig.thinkingConfig);
  assert.equal(fetch.calls[1].body.generationConfig.responseMimeType, "application/json");
});

