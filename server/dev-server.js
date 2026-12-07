// Local preview of the website with the AI endpoint, no install needed (Node.js 18+):
//   macOS/Linux:         GEMINI_API_KEY=your-key node server/dev-server.js
//   Windows PowerShell:  $env:GEMINI_API_KEY="your-key"; node server/dev-server.js
// Then open http://localhost:8080. Without a key everything works except photo scan and AI help.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { handleAI } = require("./ai-core.js");

const ROOT = path.resolve(__dirname, "..", "site");
const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = 6 * 1024 * 1024;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon",
};

function serveFile(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  let file = path.normalize(path.join(ROOT, urlPath === "/" ? "index.html" : urlPath));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) file = path.join(file, "index.html");
    fs.readFile(file, (err2, data) => {
      if (err2) {
        fs.readFile(path.join(ROOT, "404.html"), (e3, page) => {
          res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          res.end(e3 ? "Not found" : page);
        });
        return;
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(data);
    });
  });
}

function serveApi(req, res) {
  const chunks = [];
  let size = 0;
  req.on("data", (c) => {
    size += c.length;
    if (size > MAX_BODY) { res.writeHead(413, { "Content-Type": "application/json" }); res.end('{"error":"too_large"}'); req.destroy(); return; }
    chunks.push(c);
  });
  req.on("end", async () => {
    if (res.writableEnded) return;
    const out = await handleAI({ method: req.method, headers: req.headers, body: Buffer.concat(chunks), ip: req.socket.remoteAddress }, process.env);
    res.writeHead(out.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(out.body));
  });
}

http.createServer((req, res) => {
  if (req.url.split("?")[0] === "/api/ai") serveApi(req, res);
  else serveFile(req, res);
}).listen(PORT, "127.0.0.1", () => {
  console.log("Culinary Compass running at http://localhost:" + PORT +
    (process.env.GEMINI_API_KEY ? "  (photo scan on)" : "  (photo scan off: GEMINI_API_KEY not set)"));
});
