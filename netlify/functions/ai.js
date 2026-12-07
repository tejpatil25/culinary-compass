// Netlify function, served at /api/ai through the redirect in netlify.toml (see server/ai-core.js).
// Set GEMINI_API_KEY in Netlify > Site configuration > Environment variables.
"use strict";
const { handleAI } = require("../../server/ai-core.js");

exports.handler = async (event) => {
  const headers = {};
  for (const [k, v] of Object.entries(event.headers || {})) headers[k.toLowerCase()] = v;
  const body = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body;
  const out = await handleAI({
    method: event.httpMethod,
    headers,
    body,
    ip: headers["x-nf-client-connection-ip"] || String(headers["x-forwarded-for"] || "").split(",")[0].trim(),
  }, process.env);
  return {
    statusCode: out.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(out.body),
  };
};
