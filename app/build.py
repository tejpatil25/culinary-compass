"""Build Culinary Compass.

Writes two things from app/src + data/recipes.json:

  app/index.html   one self-contained file: opens by double-click and works offline.
  site/            the website to upload (Vercel, Netlify or any static host):
                   index.html, service worker, web manifest, icons, robots.txt, 404 page
                   and the font licences.

Everything the page needs is inlined: styles.css, the JS modules (in order), the fonts as
base64 @font-face, the illustrations as an SVG sprite, and data/recipes.json byte-for-byte
(so Python and the browser read the very same data).  Run:  python app/build.py
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import shutil
import urllib.parse
from pathlib import Path

APP = Path(__file__).resolve().parent
ROOT = APP.parent
SRC = APP / "src"
SITE = ROOT / "site"
JS_ORDER = [
    "recommender.js", "util.js", "data.js", "store.js", "smart.js", "ai.js",
    "views/photos.js", "views/find.js", "views/results.js", "views/recipe.js", "views/cook.js", "views/pages.js",
    "app.js",
]
FONTS = [
    ("Averia Serif Libre", 400, "averia-serif-libre-latin-400-normal.woff2"),
    ("Averia Serif Libre", 700, "averia-serif-libre-latin-700-normal.woff2"),
    ("Baloo 2", 400, "baloo-2-latin-400-normal.woff2"),
    ("Baloo 2", 600, "baloo-2-latin-600-normal.woff2"),
    ("Baloo 2", 700, "baloo-2-latin-700-normal.woff2"),
]
ICONS = ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon-32.png"]
# The only URL allowed in the page is the SVG namespace (a name, not a request).
ALLOWED_URL_PREFIXES = ("http://www.w3.org/2000/svg",)

WEB_HEAD = """<link rel="icon" type="image/png" sizes="32x32" href="icons/favicon-32.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<link rel="manifest" href="manifest.webmanifest">"""

SERVICE_WORKER = """// Culinary Compass service worker: keeps the app available offline after the first visit.
const CACHE = "culinary-compass-%(version)s";
const ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png",
  "./icons/icon-maskable-512.png", "./icons/apple-touch-icon.png", "./icons/favicon-32.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate") {
    // Pages: try the network first so updates show up, fall back to the cached copy offline.
    event.respondWith(fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put("./index.html", copy));
      return res;
    }).catch(() => caches.match("./index.html")));
    return;
  }
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
"""

MANIFEST = {
    "name": "Culinary Compass",
    "short_name": "Culinary",
    "description": "Find recipes from the ingredients you already have.",
    "start_url": "./",
    "scope": "./",
    "display": "standalone",
    "background_color": "#F6EFEB",
    "theme_color": "#F6EFEB",
    "icons": [
        {"src": "icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
        {"src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
        {"src": "icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}

PAGE_404 = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found · Culinary Compass</title>
<link rel="icon" type="image/png" href="/icons/favicon-32.png">
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #F6EFEB;
         color: #51271D; font-family: Georgia, "Times New Roman", serif; text-align: center; padding: 24px; }
  h1 { color: #CB2127; font-weight: 400; font-size: 2.2rem; margin: 16px 0 8px; }
  p { font-family: "Trebuchet MS", sans-serif; font-size: 1.05rem; margin: 0 0 22px; }
  a { display: inline-block; background: #CB2127; color: #fff; text-decoration: none; padding: 12px 22px; border-radius: 12px;
      font-family: "Trebuchet MS", sans-serif; font-weight: 700; }
  a:focus-visible { outline: 3px solid #51271D; outline-offset: 3px; }
</style>
</head>
<body>
<main>
  <img src="/icons/icon-192.png" width="96" height="96" alt="">
  <h1>This page isn't on the menu</h1>
  <p>The link may be old or mistyped.</p>
  <a href="/">Back to Culinary Compass</a>
</main>
</body>
</html>
"""


def font_faces() -> str:
    out = ["/* Averia Serif Libre (c) Dan Sayers; Baloo 2 (c) Ek Type. Both under the SIL Open Font License 1.1, see licenses/. */"]
    for family, weight, file in FONTS:
        b64 = base64.b64encode((APP / "assets" / "fonts" / file).read_bytes()).decode()
        out.append(f"@font-face{{font-family:'{family}';font-style:normal;font-weight:{weight};"
                   f"font-display:swap;src:url(data:font/woff2;base64,{b64}) format('woff2');}}")
    return "\n".join(out)


def sprite() -> str:
    symbols = []
    for svg in sorted((APP / "assets" / "illustrations").glob("*.svg")):
        text = svg.read_text()
        vb = re.search(r'viewBox="([^"]+)"', text).group(1)
        inner = re.sub(r"^.*?<svg[^>]*>", "", text, flags=re.S)
        inner = re.sub(r"</svg>\s*$", "", inner.strip())
        symbols.append(f'    <symbol id="ill-{svg.stem}" viewBox="{vb}"><g filter="url(#pencil)">{inner}</g></symbol>')
    return "\n".join(symbols)


def favicon_data_uri() -> str:
    svg = (APP / "assets" / "icons" / "icon.svg").read_text().strip()
    return "data:image/svg+xml," + urllib.parse.quote(svg, safe=" =:/'\"")


def render(web: bool) -> str:
    template = (SRC / "index.template.html").read_text()
    css = (SRC / "styles.css").read_text()
    js = "\n".join(f"/* ---- {name} ---- */\n" + (SRC / name).read_text() for name in JS_ORDER)
    data_bytes = (ROOT / "data" / "recipes.json").read_bytes()
    data_text = data_bytes.decode("utf-8")
    meta = json.loads(data_text)["meta"]
    html = (template
            .replace("{{HTML_ATTRS}}", ' data-web="true"' if web else "")
            .replace("{{HEAD_EXTRA}}", WEB_HEAD if web else "")
            .replace("{{FAVICON}}", favicon_data_uri())
            .replace("{{FONTS}}", font_faces())
            .replace("{{CSS}}", css)
            .replace("{{SPRITE}}", sprite())
            .replace("{{DATA_SHA}}", hashlib.sha256(data_bytes).hexdigest())
            .replace("{{RECIPE_COUNT}}", str(meta["recipes"]))
            .replace("{{DATA}}", data_text.replace("</", "<\\/"))   # cannot close the <script> early
            .replace("{{JS}}", js))
    leftovers = re.findall(r"\{\{[A-Z_]+\}\}", html)
    assert not leftovers, f"unfilled placeholders: {leftovers}"
    urls = set(re.findall(r"https?://[^\s\"'<>)]+", html))
    bad = {u for u in urls if not u.startswith(ALLOWED_URL_PREFIXES)}
    assert not bad, f"unexpected URLs in the app: {bad}"
    return html


def build() -> None:
    standalone = render(web=False)
    (APP / "index.html").write_text(standalone, encoding="utf-8")

    web = render(web=True)
    if SITE.exists():
        shutil.rmtree(SITE)
    (SITE / "icons").mkdir(parents=True)
    (SITE / "licenses").mkdir()
    (SITE / "index.html").write_text(web, encoding="utf-8")
    version = hashlib.sha256(web.encode("utf-8")).hexdigest()[:12]
    (SITE / "sw.js").write_text(SERVICE_WORKER % {"version": version}, encoding="utf-8")
    (SITE / "manifest.webmanifest").write_text(json.dumps(MANIFEST, indent=2), encoding="utf-8")
    (SITE / "robots.txt").write_text("User-agent: *\nAllow: /\n", encoding="utf-8")
    (SITE / "404.html").write_text(PAGE_404, encoding="utf-8")
    for icon in ICONS:
        shutil.copy2(APP / "assets" / "icons" / icon, SITE / "icons" / icon)
    for lic in (APP / "assets" / "fonts").glob("OFL-*.txt"):
        shutil.copy2(lic, SITE / "licenses" / lic.name)

    count = json.loads((ROOT / "data" / "recipes.json").read_text())["meta"]["recipes"]
    print(f"built app/index.html ({len(standalone) / 1024:.0f} KB) and site/ ({len(web) / 1024:.0f} KB page, "
          f"service worker {version}), {count} recipes")


if __name__ == "__main__":
    build()
