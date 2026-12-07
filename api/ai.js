// Vercel serverless function: POST /api/ai (see server/ai-core.js).
// Set GEMINI_API_KEY in Vercel > Project > Settings > Environment Variables.
"use strict";
const { handleAI } = require("../server/ai-core.js");

module.exports = async function handler(req, res) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const out = await handleAI({
    method: req.method,
    headers: req.headers,
    body: req.body,
    ip: forwarded || (req.socket && req.socket.remoteAddress) || "",
  }, process.env);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.statusCode = out.status;
  res.end(JSON.stringify(out.body));
};
