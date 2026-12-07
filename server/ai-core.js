/* Culinary Compass AI endpoint (shared by Vercel, Netlify and the local dev server).
 *
 * The Gemini API key lives only in the host's environment variable GEMINI_API_KEY.
 * Visitors never see or enter it. The endpoint accepts three fixed tasks, and the
 * prompts are written here on the server, so it cannot be used as a general Gemini relay:
 *   scan      photo of ingredients  -> { items: ["tomato", "paneer", ...] }
 *   swaps     recipe + missing items -> { text }
 *   simplify  recipe steps           -> { text }
 * GET returns { ready: true|false } so you can check a deployment in the browser.
 */
"use strict";

const DEFAULT_MODEL = "gemini-flash-latest";
const DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MAX_IMAGE_CHARS = 4000000;          // base64 length, about 3 MB of image
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const TIMEOUT_MS = 20000;
const RATE_WINDOW_MS = 10 * 60 * 1000;    // per visitor: 60 requests per 10 minutes (up to 8 photos per scan)
const RATE_MAX = 60;

const hits = new Map();

class HttpError extends Error {
  constructor(status, code, message, detail) {
    super(message);
    this.status = status;
    this.code = code;
    // Google's reason, without the key, so the site owner can see what went wrong.
    this.detail = detail ? ["gemini", detail.model, detail.status, detail.reason, detail.message].filter(Boolean).join(" ").slice(0, 300) : "";
  }
}

function clip(value, max) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanList(arr, maxItems, maxLen) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, maxItems).map((x) => clip(x, maxLen)).filter(Boolean);
}

function header(headers, name) {
  if (!headers) return "";
  const v = headers[name] !== undefined ? headers[name] : headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : (v || "");
}

/** Browsers send Origin on cross-site requests; reject other websites using this endpoint. */
function originAllowed(headers, env) {
  const origin = header(headers, "origin");
  if (!origin) return true;
  const allowed = clip(env.ALLOWED_ORIGINS || "", 2000).split(",").map((s) => s.trim()).filter(Boolean);
  if (allowed.length) return allowed.includes(origin);
  let host;
  try { host = new URL(origin).host; } catch (e) { return false; }
  return host === header(headers, "x-forwarded-host") || host === header(headers, "host");
}

function rateLimited(ip, now) {
  const key = ip || "unknown";
  const list = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {                 // keep memory bounded on long-lived instances
    for (const [k, v] of hits) if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
  }
  return list.length > RATE_MAX;
}

function parseBody(body) {
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) return body;
  const text = Buffer.isBuffer(body) ? body.toString("utf8") : String(body || "");
  if (text.length > MAX_IMAGE_CHARS + 20000) throw new HttpError(413, "too_large", "That photo is too large.");
  try { return JSON.parse(text || "{}"); } catch (e) { throw new HttpError(400, "bad_json", "The request could not be read."); }
}

function buildRequest(input) {
  const task = clip(input.task, 20);
  if (task === "scan") {
    const img = input.image || {};
    const mime = clip(img.mimeType, 40).toLowerCase();
    const data = typeof img.data === "string" ? img.data : "";
    if (!ALLOWED_MIME.has(mime)) throw new HttpError(400, "bad_image", "Use a JPG, PNG or WebP photo.");
    if (!data || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=\s]+$/.test(data)) {
      throw new HttpError(data.length > MAX_IMAGE_CHARS ? 413 : 400, "bad_image", "That photo could not be read.");
    }
    return {
      task,
      parts: [
        { text: "You are looking at a photo of someone's fridge, shelf or kitchen counter. List the raw food " +
                "ingredients you can clearly see, such as vegetables, fruit, dairy, eggs, meat, grains, pulses and " +
                "sauces. Use short common English names in the singular (for example 'tomato', 'paneer', " +
                "'bell pepper'). Skip packaging, brands, cooked dishes and anything you are unsure about. " +
                "Return at most 20 items." },
        { inline_data: { mime_type: mime, data: data.replace(/\s+/g, "") } },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: { type: "ARRAY", items: { type: "STRING" } },
      },
    };
  }
  if (task === "swaps" || task === "simplify") {
    const r = input.recipe || {};
    const name = clip(r.name, 80);
    if (!name) throw new HttpError(400, "bad_recipe", "Recipe details are missing.");
    if (task === "swaps") {
      const ingredients = cleanList(r.ingredients, 40, 80);
      const missing = cleanList(input.missing, 20, 40);
      const diet = clip(input.diet, 20) || "no restriction";
      return {
        task,
        parts: [{ text: "I am cooking " + name + " (" + (clip(r.cuisine, 30) || "home style") + "). Ingredients: " +
          (ingredients.join("; ") || "not listed") + ". I do not have: " +
          (missing.length ? missing.join(", ") : "nothing, but suggest one or two smart swaps anyway") +
          ". My diet: " + diet + ". For each missing ingredient give one practical substitute found in an Indian " +
          "home kitchen, with the amount, one line each, written as 'missing: substitute (amount)'. Respect the diet. " +
          "Under 120 words. Plain text, no markdown." }],
      };
    }
    const steps = cleanList(r.steps, 15, 400);
    if (!steps.length) throw new HttpError(400, "bad_recipe", "Recipe steps are missing.");
    return {
      task,
      parts: [{ text: "Rewrite these cooking steps for a tired beginner cook. At most 6 short numbered steps. " +
        "Keep every quantity, time and temperature. Plain text, no markdown.\n\nRecipe: " + name + "\n" +
        steps.map((s, i) => (i + 1) + ". " + s).join("\n") }],
    };
  }
  throw new HttpError(400, "bad_task", "Unknown request.");
}

/** Turns the model's answer for a photo into a clean list of ingredient names. */
function parseScan(text) {
  let arr = null;
  try { arr = JSON.parse(text); } catch (e) {
    const m = String(text).match(/\[[\s\S]*\]/);
    if (m) { try { arr = JSON.parse(m[0]); } catch (e2) { arr = null; } }
  }
  if (!Array.isArray(arr)) arr = String(text).split(/[\n,]/);
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    const name = String(raw).toLowerCase().replace(/[^a-z\- ]+/g, " ").replace(/\s+/g, " ").trim();
    if (name.length < 2 || name.length > 40 || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length >= 20) break;
  }
  return out;
}

// Models tried in order. A model that is retired or not open to this key is skipped, so the
// site keeps working when Google renames models. GEMINI_MODEL, if set, is tried first.
const FALLBACK_MODELS = ["gemini-flash-latest", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash"];
const BUDGET_MS = 26000;                    // stays inside the 30 s function limit
const ATTEMPT_MS = 9000;                    // a healthy model lists a photo in a few seconds
// Listing ingredients needs little reasoning, so ask for a quick answer. Models that don't
// know this setting reject it, and the request is then repeated without extra settings.
const QUICK = { thinkingConfig: { thinkingLevel: "low" } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Google's own reason for a failed call, for the logs and the response's "detail" field. */
async function readError(res) {
  let info = {};
  try { info = (await res.json()).error || {}; } catch (e) { info = {}; }
  const reasons = (info.details || []).map((d) => d && d.reason).filter(Boolean);
  return {
    status: res.status,
    reason: String(reasons[0] || info.status || ""),
    message: String(info.message || "").replace(/\s+/g, " ").slice(0, 200),
  };
}

async function callGemini(req, env, fetchImpl, timeoutMs, deps) {
  const d = deps || {};
  const wait = d.sleep || sleep;
  const clock = d.clock || Date.now;
  const started = clock();
  const base = (env.GEMINI_API_BASE || DEFAULT_BASE).replace(/\/+$/, "");
  const wanted = /^[a-z0-9.\-]+$/i.test(env.GEMINI_MODEL || "") ? [env.GEMINI_MODEL] : [];
  const models = Array.from(new Set(wanted.concat(FALLBACK_MODELS)));
  const gone = new Set();                     // models that don't exist or aren't open to this key
  const body = { contents: [{ role: "user", parts: req.parts }] };
  body.generationConfig = Object.assign({}, req.generationConfig || {}, QUICK);

  let i = 0, pass = 0, last = null, busyCount = 0, tries = 0;
  for (;;) {
    if (i >= models.length) {
      // Every model was busy or slow: one more round after a short pause, if time allows.
      if (pass === 0 && BUDGET_MS - (clock() - started) > 6000 && models.some((m) => !gone.has(m))) {
        pass = 1; i = 0; await wait(800); continue;
      }
      break;
    }
    const model = models[i];
    if (gone.has(model)) { i++; continue; }
    const left = BUDGET_MS - (clock() - started);
    if (left < 1500 || tries >= 12) break;
    tries++;
    const finalTry = pass === 1 && models.slice(i + 1).every((m) => gone.has(m));
    const limit = Math.min(timeoutMs, left, finalTry ? left : ATTEMPT_MS);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), limit);
    let res;
    try {
      res = await fetchImpl(base + "/models/" + encodeURIComponent(model) + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": String(env.GEMINI_API_KEY || "").trim() },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      const timedOut = e && e.name === "AbortError";
      last = { model, status: timedOut ? 504 : 502, reason: timedOut ? "TIMEOUT" : "NETWORK", message: timedOut ? "no answer within " + Math.round(limit / 1000) + " s" : String((e && e.message) || "") };
      console.error("Gemini " + model + " failed: " + last.status + " " + last.reason + " " + last.message);
      i++; continue;                                    // slow or unreachable: try the next model
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) {
      let json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      const parts = json && (((json.candidates || [])[0] || {}).content || {}).parts;
      const text = Array.isArray(parts) ? parts.filter((p) => p && !p.thought).map((p) => p.text || "").join("").trim() : "";
      if (text) return text;
      last = { model, status: 502, reason: "EMPTY", message: json ? "empty answer" : "unreadable answer" };
      console.error("Gemini " + model + " failed: " + last.reason + " " + last.message);
      i++; continue;
    }

    last = await readError(res);
    last.model = model;
    console.error("Gemini " + model + " failed: " + last.status + " " + last.reason + " " + last.message);
    const msg = last.message.toLowerCase();

    if (last.status === 400 && /api_key_invalid|api key not valid|api key expired/i.test(last.reason + " " + last.message)) {
      throw new HttpError(502, "key", "Photo scan isn't set up correctly on this site yet.", last);
    }
    if (last.status === 400 && Object.keys(body.generationConfig || {}).length && /schema|response_mime|responsemimetype|json mode|generation_config|generationconfig|thinking/.test(msg)) {
      // A setting this model doesn't accept: keep only what it understands and ask again.
      if (/thinking/.test(msg) && body.generationConfig.thinkingConfig) delete body.generationConfig.thinkingConfig;
      else delete body.generationConfig;
      continue;
    }
    if (last.status === 404 || /not found|not supported for generatecontent|is not available|no longer available|deprecated/.test(msg)) {
      gone.add(model); i++; continue;                   // retired or renamed model
    }
    if (last.status === 429 || last.status >= 500) {
      if (last.status === 429) busyCount++;
      i++; continue;                                    // busy right now: another model usually isn't
    }
    if (last.status === 403 && !/api key|service_disabled|api has not been used/.test(msg + " " + last.reason.toLowerCase())) {
      gone.add(model); i++; continue;                   // this model isn't open to this key
    }
    break;
  }
  if (last && (last.status === 401 || last.status === 403)) {
    throw new HttpError(502, "key", "Photo scan isn't set up correctly on this site yet.", last);
  }
  if (last && last.status === 429 && busyCount >= tries - 1) throw new HttpError(429, "busy", "Lots of people are scanning right now. Try again in a minute.", last);
  if (last && last.status === 504) throw new HttpError(504, "timeout", "The scanner took too long. Try again.", last);
  if (last && last.reason === "EMPTY") throw new HttpError(502, "empty", "The scanner returned an empty answer. Try another photo.", last);
  throw new HttpError(502, "upstream", "The scanner is busy right now. Try again in a moment.", last);
}

/**
 * req: { method, headers, body, ip }   env: environment variables
 * deps: { fetch, now, timeoutMs } (injected in tests)
 * Returns { status, body } where body is a plain object to send as JSON.
 */
async function handleAI(req, env, deps) {
  const e = env || process.env;
  const d = deps || {};
  const fetchImpl = d.fetch || globalThis.fetch;
  const now = d.now ? d.now() : Date.now();
  try {
    const method = String(req.method || "GET").toUpperCase();
    const hasKey = Boolean(String(e.GEMINI_API_KEY || "").trim());
    if (method === "GET") return { status: 200, body: { ready: hasKey } };
    if (method !== "POST") throw new HttpError(405, "method", "Use POST.");
    if (!originAllowed(req.headers, e)) throw new HttpError(403, "origin", "Requests from other websites are not allowed.");
    if (!hasKey) throw new HttpError(503, "not_configured", "Photo scan is not set up on this site yet.");
    if (rateLimited(req.ip, now)) throw new HttpError(429, "busy", "Too many requests right now. Try again in a minute.");
    const request = buildRequest(parseBody(req.body));
    const text = await callGemini(request, e, fetchImpl, d.timeoutMs || TIMEOUT_MS, d);
    if (request.task === "scan") return { status: 200, body: { items: parseScan(text) } };
    return { status: 200, body: { text: text.slice(0, 2000) } };
  } catch (err) {
    if (err instanceof HttpError) {
      const body = { error: err.code, message: err.message };
      if (err.detail) body.detail = err.detail;
      return { status: err.status, body };
    }
    console.error("AI endpoint error: " + (err && err.message));
    return { status: 500, body: { error: "server", message: "Something went wrong. Try again." } };
  }
}

function resetRateLimit() { hits.clear(); }

module.exports = { handleAI, parseScan, buildRequest, resetRateLimit, DEFAULT_MODEL, FALLBACK_MODELS };
