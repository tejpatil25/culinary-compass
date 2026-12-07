"""End-to-end checks for Culinary Compass in headless Chromium (Playwright).

What it does
  * opens app/index.html straight from disk (file://) with the network switched OFF,
  * walks every screen at 360, 768 and 1280 px wide, taking screenshots,
  * fails on console errors/warnings, page errors, unhandled rejections and any request
    that is not file:, data: or blob:,
  * checks there is no horizontal overflow and that controls are at least 44 px,
  * checks keyboard use, reduced motion, dark theme, cookbook export/import, About and Settings,
  * runs the website build (site/) behind the real AI endpoint code (server/dev-server.js)
    with a fake Gemini and Chrome's fake camera, to test the + menu, the in-app camera,
    gallery photos, retry, removal, the 8-photo limit, the kitchen helper, the service worker,
    offline reloads and the 404 page, and that the key never reaches the browser,
  * measures the median in-browser latency of recommend() on the 10 test pantries,
  * repeats a smoke run through `python -m http.server`.

Run: python app/tests/e2e_playwright.py   (writes python/evaluation/e2e_results.json)
"""
from __future__ import annotations

import json
import re
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
INDEX = ROOT / "app" / "index.html"
SHOTS = ROOT / "docs" / "screenshots"
OUT = ROOT / "python" / "evaluation" / "e2e_results.json"
PANTRIES = json.loads((ROOT / "python" / "evaluation" / "pantries.json").read_text())
VIEWPORTS = {"360": (360, 780), "768": (768, 1024), "1280": (1280, 900)}
CHROME = shutil.which("google-chrome") or shutil.which("chromium") or None
TMP = Path(tempfile.gettempdir())

results = {"checks": [], "errors": [], "requests": [], "screenshots": []}


def check(name, ok, detail=""):
    results["checks"].append({"name": name, "ok": bool(ok), "detail": str(detail)[:300]})
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail and not ok else ""))
    return ok


def watch(page, tag, allow_hosts=(), expected=()):
    """expected: console messages a sub-test causes on purpose (for example a 404 page)."""
    def on_console(m):
        if m.type in ("error", "warning") and not any(e in m.text for e in expected):
            results["errors"].append(f"[{tag}] console.{m.type}: {m.text}")
    page.on("console", on_console)
    page.on("pageerror", lambda e: results["errors"].append(f"[{tag}] pageerror: {e}"))

    def on_request(r):
        u = r.url
        if u.startswith(("file:", "data:", "blob:")) or any(u.startswith(h) for h in allow_hosts):
            return
        results["requests"].append(f"[{tag}] {r.method} {u[:120]}")
    page.on("request", on_request)


def shot(page, name, full=True):
    path = SHOTS / f"{name}.png"
    if not name.startswith("1280"):
        # Phones and tablets have a fixed bottom tab bar, so save what the user sees on screen;
        # a full-page copy goes to the temp folder for review.
        page.screenshot(path=str(TMP / f"cc-full-{name}.png"), full_page=True)
        full = False
    page.screenshot(path=str(path), full_page=full)
    results["screenshots"].append(path.name)


def layout_ok(page, label):
    over = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    check(f"{label}: no horizontal overflow", over <= 1, f"overflow {over}px")
    small = page.evaluate("""() => {
      const sel = 'button, .btn, .icon-btn, nav.main a, .pill span, .seg span, .chip .x, input.input, .switch, select, textarea';
      const out = [];
      for (const el of document.querySelectorAll(sel)) {
        if (el.closest('[hidden], [inert]') || el.closest('.sr-only')) continue;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
        if (r.height < 43.5 || r.width < 39.5) out.push((el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
      return out;
    }""")
    check(f"{label}: touch targets >= 44px", not small, ", ".join(small[:6]))


def go(page, hash_):
    page.evaluate(f"location.hash = '{hash_}'")
    page.wait_for_timeout(250)


SAMPLE = ["bell peppers", "cottage cheese", "spinach", "yogurt"]


def load_sample_and_find(page):
    """Types a sample pantry and filters through the UI, then runs the search."""
    go(page, "#/find")
    page.get_by_role("button", name="Clear", exact=True).click()
    box = page.get_by_label("Ingredients you have")
    for item in SAMPLE:
        box.fill(item)
        box.press("Enter")
    page.locator("label.pill:has(input[name=occasion][value='Quick weekday'])").click()
    page.locator("label.pill:has(input[name=diet][value=Vegetarian])").click()
    page.locator("label.pill:has(input[name=method][value=simple])").click()
    page.locator("#time").fill("30")
    page.get_by_role("button", name="Find recipes").click()
    page.wait_for_selector(".rcard.in", timeout=4000)
    page.wait_for_timeout(700)


def run_viewport(browser, vp, size):
    ctx = browser.new_context(viewport={"width": size[0], "height": size[1]}, accept_downloads=True)
    ctx.set_offline(True)
    page = ctx.new_page()
    watch(page, vp)
    url = INDEX.as_uri()

    # Intro (only screenshot it once, at desktop width)
    page.goto(url + "#/find")
    if vp == "1280":
        page.wait_for_timeout(450)
        check("intro: compass overlay shows on open", page.locator("#intro:not([hidden])").count() == 1)
        shot(page, "1280-00-intro", full=False)
    try:
        page.wait_for_selector("#intro", state="detached", timeout=5000)
    except Exception:
        pass
    check(f"{vp}: intro removed after animation", page.locator("#intro").count() == 0)

    # Find screen
    shot(page, f"{vp}-01-find", full=vp != "1280")
    layout_ok(page, f"{vp} find")
    check(f"{vp}: offline copy explains photo scan needs the website", "website version" in page.locator(".photo-row").inner_text())
    page.locator("#photo-add").focus()
    page.keyboard.press("Enter")
    page.wait_for_timeout(200)
    check(f"{vp}: + in the bar opens a Camera/Gallery menu from the keyboard", page.locator("#photo-menu").is_visible()
          and page.evaluate("document.activeElement.getAttribute('role')") == "menuitem"
          and [t.split("\n")[0] for t in page.get_by_role("menuitem").all_inner_texts()] == ["Camera", "Gallery"])
    check(f"{vp}: offline copy disables the photo options and says why", page.locator("#photo-menu [aria-disabled=true]").count() == 2
          and "website version" in page.locator("#photo-menu").inner_text())
    page.keyboard.press("ArrowDown")
    moved = page.evaluate("document.activeElement.textContent").startswith("Gallery")
    page.keyboard.press("Escape")
    check(f"{vp}: arrow keys move in the menu; Escape closes it and returns focus to +", moved and page.locator("#photo-menu").is_hidden()
          and page.evaluate("document.activeElement.id") == "photo-add")
    box = page.get_by_label("Ingredients you have")
    box.fill("tomatoe")
    box.press("Enter")
    page.wait_for_timeout(150)
    check(f"{vp}: typo 'tomatoe' becomes chip 'tomato'", page.locator(".chip", has_text="tomato").count() == 1)
    check(f"{vp}: correction is announced", "Corrected" in page.locator(".note-live").first.inner_text())
    box.fill("caps")
    page.wait_for_timeout(150)
    opts = page.locator(".listbox:not([hidden]) li")
    check(f"{vp}: autocomplete offers capsicum -> bell pepper", opts.count() >= 1 and "bell pepper" in opts.first.inner_text())
    if vp == "1280":
        shot(page, "1280-02-autocomplete", full=False)
    box.press("ArrowDown")
    box.press("Enter")
    check(f"{vp}: keyboard pick from autocomplete adds chip", page.locator(".chip", has_text="bell pepper").count() == 1)
    page.locator("#leftover").check(force=True)
    page.wait_for_timeout(450)   # let the 260 ms chip scale-in finish before measuring
    layout_ok(page, f"{vp} find with chips")
    page.locator(".chip .soon").first.click()
    check(f"{vp}: use-soon toggle marks a chip", page.locator(".chip.expiring").count() == 1)
    page.locator("#leftover").uncheck(force=True)

    # Results for a sample pantry
    load_sample_and_find(page)
    cards = page.locator(".rcard")
    check(f"{vp}: five result cards", cards.count() == 5, cards.count())
    ring = page.locator(".rcard .ring .n").first.inner_text()
    check(f"{vp}: match ring animated to a value", ring.endswith("%") and ring != "0%", ring)
    shot(page, f"{vp}-03-results")
    layout_ok(page, f"{vp} results")
    page.locator(".rcard").first.get_by_role("button", name="Flip card").click()
    page.wait_for_timeout(400)
    check(f"{vp}: card flips to missing ingredients", page.locator(".rcard.flipped .back .missing-list, .rcard.flipped .back p").count() >= 1)
    check(f"{vp}: back face no longer inert after flip", page.evaluate("() => !document.querySelector('.rcard.flipped .back').inert"))
    shot(page, f"{vp}-04-card-back", full=False)
    page.locator(".rcard.flipped").get_by_role("button", name="Flip back").click()
    page.wait_for_timeout(300)

    # Save + list from the card
    page.locator(".rcard").first.get_by_role("button", name="Save").click()
    page.locator(".rcard").first.get_by_role("button", name="Add missing").click()
    page.wait_for_timeout(200)

    # Recipe detail
    first_id = page.locator(".rcard h3 a").first.get_attribute("href")
    go(page, first_id)
    page.wait_for_selector(".ing-list li")
    before = page.locator(".ing-list .qty").first.inner_text()
    page.locator(".seg label", has_text="4 people").click()
    after = page.locator(".ing-list .qty").first.inner_text()
    check(f"{vp}: serving scaler changes quantities", before != after, f"{before} -> {after}")
    check(f"{vp}: nutrition marked as estimate", page.locator(".estimate").count() == 1)
    page.get_by_role("button", name="Suggest swaps for what I'm missing").click()
    page.wait_for_timeout(150)
    check(f"{vp}: kitchen helper on the offline copy explains it needs the website", "website version" in page.locator("#gem-h").locator("..").inner_text())
    shot(page, f"{vp}-05-recipe")
    layout_ok(page, f"{vp} recipe")

    # Cook mode
    page.get_by_role("button", name="Start cook mode").click()
    page.wait_for_selector(".cook")
    check(f"{vp}: cook mode opens as a dialog", page.locator(".cook[role=dialog]").count() == 1)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(100)
    step = page.locator(".cook-count").inner_text()
    check(f"{vp}: arrow key advances step", step.startswith("Step 2"), step)
    # move to a step with a timer, if any, and start it with T
    for _ in range(8):
        if page.locator(".cook-timer:not([hidden])").count():
            break
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(60)
    if page.locator(".cook-timer:not([hidden])").count():
        start = page.locator(".cook-timer .clock").inner_text()
        page.keyboard.press("t")
        page.wait_for_timeout(1300)
        now = page.locator(".cook-timer .clock").inner_text()
        check(f"{vp}: step timer counts down", start != now, f"{start} -> {now}")
    shot(page, f"{vp}-06-cook-mode", full=False)
    layout_ok(page, f"{vp} cook mode")
    page.keyboard.press("Escape")
    page.wait_for_timeout(150)
    check(f"{vp}: Esc leaves cook mode", page.locator(".cook").count() == 0)

    # Cookbook: note, export, import
    go(page, "#/cookbook")
    ta = page.locator(".book-item textarea").first
    ta.fill("Less chilli for Aai. Add lemon at the end.")
    page.wait_for_timeout(600)
    with page.expect_download() as dl:
        page.get_by_role("button", name="Export JSON").click()
    path = dl.value.path()
    exported = json.loads(Path(path).read_text())
    check(f"{vp}: cookbook export has the note", exported["recipes"][0]["note"].startswith("Less chilli"))
    page.evaluate("() => { const s = JSON.parse(localStorage.getItem('culinary-compass.v1')); s.cookbook = []; localStorage.setItem('culinary-compass.v1', JSON.stringify(s)); }")
    page.reload()
    page.wait_for_selector("#intro", state="detached", timeout=5000)
    check(f"{vp}: cookbook empty after clearing storage", page.locator(".book-item").count() == 0)
    page.locator("#import-file").set_input_files(path)
    page.wait_for_timeout(500)
    toast_text = page.locator("#toast").inner_text()
    check(f"{vp}: cookbook import restores recipe and note", "1 new" in toast_text and page.locator(".book-item textarea").count() == 1
          and "Less chilli" in page.locator(".book-item textarea").first.input_value(), toast_text)
    shot(page, f"{vp}-07-cookbook")
    layout_ok(page, f"{vp} cookbook")

    # Shopping list
    go(page, "#/list")
    check(f"{vp}: shopping list has items", page.locator(".shop li").count() >= 1)
    page.get_by_role("button", name="Copy").click()
    page.wait_for_timeout(300)
    check(f"{vp}: copy button copies the list", "Copied" in page.locator("#toast").inner_text(), page.locator("#toast").inner_text())
    shot(page, f"{vp}-08-shopping-list")
    layout_ok(page, f"{vp} list")

    # Settings + dark theme
    go(page, "#/settings")
    page.wait_for_selector("#toast", state="hidden", timeout=4000)
    shot(page, f"{vp}-09-settings")
    layout_ok(page, f"{vp} settings")
    check(f"{vp}: settings have no API key field", page.locator("input[type=password]").count() == 0 and "API key" not in page.inner_text("main"))
    page.locator(".pill", has_text="Dark").click()
    check(f"{vp}: dark theme applies", page.evaluate("document.documentElement.dataset.theme") == "dark")
    load_sample_and_find(page)
    shot(page, f"{vp}-10-results-dark")
    go(page, "#/settings")
    page.locator(".pill", has_text="Light").click()

    # About
    go(page, "#/about")
    shot(page, f"{vp}-11-about")
    layout_ok(page, f"{vp} about")
    about = page.evaluate("""() => { const h1 = document.querySelector('main h1'); const r = h1.getBoundingClientRect();
        const main = document.querySelector('main').getBoundingClientRect();
        return { headings: [...document.querySelectorAll('main h2')].map(x => x.textContent),
                 align: getComputedStyle(document.querySelector('.about')).textAlign,
                 offset: Math.abs((r.left + r.right) / 2 - (main.left + main.right) / 2),
                 credits: document.querySelector('.names').innerText.trim() }; }""")
    check(f"{vp}: About has only 'Why it exists' and 'Credits'", about["headings"] == ["Why it exists", "Credits"], about["headings"])
    check(f"{vp}: About title and text are centred", about["align"] == "center" and about["offset"] < 3, about)
    check(f"{vp}: Credits list only the two names", about["credits"].split("\n") == ["Tejal Patil", "Divya Kulkarni"], about["credits"])

    # No-match pantry -> illustrated notice with one action
    page.evaluate("""() => { const s = JSON.parse(localStorage.getItem('culinary-compass.v1'));
      s.pantry = ['dragon fruit','kombucha','seaweed'].map(t => ({text: t, canonical: null, kind: 'unknown', expiring: false}));
      s.filters.occasion = 'Quick weekday'; s.filters.method = ''; localStorage.setItem('culinary-compass.v1', JSON.stringify(s)); }""")
    page.reload()
    page.wait_for_selector("#intro", state="detached", timeout=5000)
    go(page, "#/results")
    page.wait_for_timeout(500)
    check(f"{vp}: no-match shows notice and five fallbacks", page.locator(".notice").count() == 1 and page.locator(".rcard").count() == 5)
    shot(page, f"{vp}-12-no-match")
    ctx.close()


def empty_states(browser):
    ctx = browser.new_context(viewport={"width": 768, "height": 1024})
    ctx.set_offline(True)
    page = ctx.new_page()
    watch(page, "empty")
    page.goto(INDEX.as_uri() + "?nointro#/cookbook")
    page.wait_for_timeout(300)
    check("empty cookbook is illustrated with one action", page.locator(".empty svg.ill").count() == 1 and page.locator(".empty a.btn").count() == 1)
    shot(page, "768-13-empty-cookbook")
    go(page, "#/list")
    check("empty shopping list is illustrated", page.locator(".empty svg.ill").count() == 1)
    go(page, "#/results")
    check("results without ingredients is illustrated", page.locator(".empty svg.ill").count() == 1)
    go(page, "#/recipe/zzz")
    check("unknown recipe is illustrated", page.locator(".empty svg.ill").count() == 1)
    go(page, "#/find")
    page.get_by_role("button", name="Find recipes").click()
    check("Find with empty pantry explains what to do", "Add at least one ingredient" in page.locator(".note-live.warn").last.inner_text())
    ctx.close()


def keyboard_and_motion(browser):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, reduced_motion="reduce")
    ctx.set_offline(True)
    page = ctx.new_page()
    watch(page, "a11y")
    page.goto(INDEX.as_uri() + "#/find")
    page.wait_for_timeout(200)
    check("reduced motion skips the intro", page.locator("#intro").count() == 0)
    page.keyboard.press("Tab")
    check("first Tab reaches the skip link", page.evaluate("document.activeElement.className") == "skip-link")
    seen, missing_ring = 0, []
    for _ in range(25):
        page.keyboard.press("Tab")
        info = page.evaluate("""() => { const el = document.activeElement; const cs = getComputedStyle(el);
            const target = el.matches('input[type=radio], input[type=checkbox]') ? el.nextElementSibling : el;
            const ts = target ? getComputedStyle(target) : cs;
            return {tag: el.tagName, label: (el.getAttribute('aria-label') || el.textContent || el.value || '').trim().slice(0, 25),
                    ring: cs.outlineStyle !== 'none' || ts.outlineStyle !== 'none' || cs.boxShadow !== 'none' ||
                          (el.closest('.chipbox') && getComputedStyle(el.closest('.chipbox')).boxShadow !== 'none')}; }""")
        if info["tag"] == "BODY":      # tabbed past the last control into browser chrome
            continue
        seen += 1
        if not info["ring"]:
            missing_ring.append(info["label"] or info["tag"])
    check("visible focus ring on the first 25 tab stops", not missing_ring, ", ".join(missing_ring[:5]))
    labelled = page.evaluate("""() => [...document.querySelectorAll('input, select, textarea')].filter(el =>
        !el.closest('.sr-only') && el.type !== 'file' && !(el.labels && el.labels.length) && !el.getAttribute('aria-label')).map(el => el.id || el.name)""")
    check("every input has a label", not labelled, labelled)
    load_sample_and_find(page)
    check("reduced motion shows results immediately", page.locator(".rcard.in").count() == 5)
    ctx.close()


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for_port(port, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        with socket.socket() as sock:
            if sock.connect_ex(("127.0.0.1", port)) == 0:
                return True
        time.sleep(0.1)
    return False


def mobile_photos(browser, base):
    """The + menu, camera and photo chips on a 360 px phone screen."""
    ctx = browser.new_context(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    watch(page, "website-360", allow_hosts=(base,))
    page.goto(base + "/#/find")
    page.wait_for_selector("#intro", state="detached", timeout=5000)
    page.click("#photo-add")
    page.wait_for_timeout(250)
    shot(page, "360-16-website-add-menu")
    layout_ok(page, "360 website + menu")
    page.get_by_role("menuitem", name=re.compile("^Camera")).click()
    page.wait_for_function("() => { const v = document.querySelector('.cam-video'); return Boolean(v && v.videoWidth > 0); }", timeout=6000)
    for n in range(3):
        page.click(".cam-shutter")
        page.locator(".cam-shot").nth(n).wait_for(timeout=3000)
    page.wait_for_timeout(300)
    shot(page, "360-17-website-camera")
    layout_ok(page, "360 website camera")
    page.click(".cam-done")
    page.locator(".photo-chip.done").nth(2).wait_for(timeout=8000)
    page.wait_for_timeout(450)
    shot(page, "360-18-website-photo-chips")
    layout_ok(page, "360 website with photos")
    rows = page.evaluate("() => new Set([...document.querySelectorAll('.photo-chip')].map(c => Math.round(c.getBoundingClientRect().top))).size")
    check("360 website: three photo chips fit on one row", rows == 1, rows)
    ctx.close()


def web_site(browser):
    """site/ served by server/dev-server.js (the same endpoint code Vercel and Netlify run),
    talking to a fake Gemini on localhost instead of Google."""
    if not shutil.which("node"):
        print("SKIP website checks: Node.js is not installed")
        return
    seen = {"keys": [], "photo": False}

    class FakeGemini(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("content-length", 0))).decode()
            seen["keys"].append(self.headers.get("x-goog-api-key"))
            seen["path"] = self.path
            photo = "inline_data" in body
            seen["photo"] = seen["photo"] or photo
            if photo:
                time.sleep(0.25)   # long enough to see photos being read
            text = '["tomatoes", "onion", "paner"]' if photo else "lemon: 1 tsp vinegar"
            out = json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(out)

        def log_message(self, *args):
            pass

    gem_port, site_port = free_port(), free_port()
    fake = ThreadingHTTPServer(("127.0.0.1", gem_port), FakeGemini)
    threading.Thread(target=fake.serve_forever, daemon=True).start()
    env = dict(os.environ, PORT=str(site_port), GEMINI_API_KEY="test-key",
               GEMINI_API_BASE=f"http://127.0.0.1:{gem_port}/v1beta")
    proc = subprocess.Popen(["node", str(ROOT / "server" / "dev-server.js")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        check("website: local server starts", wait_for_port(site_port))
        base = f"http://127.0.0.1:{site_port}"
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        watch(page, "website", allow_hosts=(base,), expected=("status of 404", "status of 503"))
        browser_bodies = []
        page.on("request", lambda r: browser_bodies.append((r.url, r.post_data or "", json.dumps(r.headers))))
        page.goto(base + "/#/find")
        page.wait_for_selector("#intro", state="detached", timeout=5000)
        check("website: /api/ai reports ready", page.evaluate("fetch('/api/ai').then(r => r.json()).then(j => j.ready)") is True)
        check("website: web manifest and icons linked", page.locator("link[rel=manifest]").count() == 1
              and page.evaluate("fetch('manifest.webmanifest').then(r => r.json()).then(m => m.icons.length)") == 3)
        check("website: service worker is active", page.evaluate("navigator.serviceWorker.ready.then(r => Boolean(r.active))") is True)
        icons = ROOT / "app" / "assets" / "icons"
        img_a, img_b = str(icons / "icon-512.png"), str(icons / "icon-192.png")
        note = lambda: page.locator(".note-live").first.inner_text()
        chips = lambda: [c.strip() for c in page.locator(".chip").all_inner_texts()]

        page.click("#photo-add")
        page.wait_for_timeout(250)
        names = [t.split("\n")[0] for t in page.get_by_role("menuitem").all_inner_texts()]
        check("website: + menu offers Camera and Gallery, with no key needed", names == ["Camera", "Gallery"]
              and page.locator("#photo-menu [aria-disabled=true]").count() == 0 and page.locator("input[type=password]").count() == 0, names)
        shot(page, "1280-14-website-add-menu", full=False)

        # In-app camera (Chrome's fake camera, permission granted by a launch flag).
        page.get_by_role("menuitem", name=re.compile("^Camera")).click()
        try:
            page.wait_for_function("() => { const v = document.querySelector('.cam-video'); return Boolean(v && v.videoWidth > 0); }", timeout=6000)
            live = True
        except Exception:
            live = False
        check("website: Camera asks for permission and shows the live preview", live and page.locator(".cam-status").is_hidden())
        check("website: page behind the camera is inert", page.evaluate("document.querySelector('.shell').inert") is True)
        page.click(".cam-shutter")
        page.locator(".cam-shot").first.wait_for(timeout=3000)
        page.click(".cam-shutter")
        page.locator(".cam-shot").nth(1).wait_for(timeout=3000)
        check("website: camera takes several photos", page.locator(".cam-shot").count() == 2 and page.locator(".cam-done").inner_text().strip() == "Done (2)")
        page.wait_for_timeout(300)
        shot(page, "1280-16-website-camera", full=False)
        page.locator(".cam-shot").first.click()
        check("website: a photo can be removed before using them", page.locator(".cam-shot").count() == 1)
        page.click(".cam-shutter")
        page.locator(".cam-shot").nth(1).wait_for(timeout=3000)
        page.click(".cam-done")
        page.wait_for_timeout(150)
        check("website: camera closes, releases the page and returns focus to +", page.locator(".camera").count() == 0
              and page.evaluate("document.querySelector('.shell').inert") is False and page.evaluate("document.activeElement.id") == "photo-add")
        check("website: camera photos appear in the ingredient bar while they are read", page.locator(".photo-chip").count() == 2
              and page.locator(".photo-chip.reading, .photo-chip.queued").count() >= 1)
        page.locator(".photo-chip.done").nth(1).wait_for(timeout=8000)
        check("website: photos become cleaned ingredient chips", sorted(chips()) == ["onion", "paneer", "tomato"], chips())
        check("website: scan message names the corrected ingredients", "added tomato, onion and paneer" in note(), note())
        page.wait_for_timeout(450)   # let the chip scale-in finish
        shot(page, "1280-15-website-photo-scan", full=False)
        check("website: Gemini key used only on the server", seen["photo"] and set(seen["keys"]) == {"test-key"}
              and not any("test-key" in u + b + h for u, b, h in browser_bodies), seen.get("path"))

        # Gallery: several photos at once; duplicates merge into one chip each.
        page.locator("#photo-gallery").set_input_files([img_a, img_b])
        page.locator(".photo-chip.done").nth(3).wait_for(timeout=8000)
        check("website: Gallery adds several photos at once", page.locator(".photo-chip").count() == 4 and len(chips()) == 3, chips())
        check("website: repeated ingredients are not added twice", "already on your list" in note(), note())

        # Removing photos removes only ingredients that no other photo shows; typed ones stay.
        box = page.get_by_label("Ingredients you have")
        box.fill("rice")
        box.press("Enter")
        for _ in range(3):
            page.locator(".photo-chip .x").first.click()
        check("website: removing a photo keeps ingredients other photos still show", sorted(chips()) == ["onion", "paneer", "rice", "tomato"], chips())
        page.locator(".photo-chip .x").first.click()
        check("website: removing the last photo removes its ingredients, not typed ones", chips() == ["rice"] and "only that photo showed" in note(), note())

        # At most 8 photos at a time.
        page.locator("#photo-gallery").set_input_files([img_a] * 5 + [img_b] * 4)
        page.locator(".photo-chip.done").nth(7).wait_for(timeout=15000)
        check("website: at most 8 photos at a time, with a note", page.locator(".photo-chip").count() == 8 and "left out" in note(), note())
        page.click("#photo-add")
        page.get_by_role("menuitem", name=re.compile("^Camera")).click()
        page.wait_for_timeout(200)
        check("website: a full bar says so instead of opening the camera", page.locator(".camera").count() == 0 and "Remove one to add more" in note())

        # Find recipes waits for photos that are still being read.
        page.get_by_role("button", name="Clear", exact=True).click()
        check("website: Clear removes photos too", page.locator(".photo-chip").count() == 0 and not chips())
        page.locator("#photo-gallery").set_input_files(img_a)
        page.get_by_role("button", name="Find recipes").click()
        page.wait_for_selector(".rcard.in", timeout=10000)
        check("website: Find recipes waits for photos still being read", page.locator(".rcard").count() == 5
              and "paneer" in page.locator("main").inner_text().split("·")[0])

        # A blocked camera explains what to do and offers the gallery.
        blocked = ctx.new_page()
        watch(blocked, "website-camera-blocked", allow_hosts=(base,))
        blocked.add_init_script("navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));")
        blocked.goto(base + "/#/find")
        blocked.wait_for_selector("main h1", timeout=5000)
        blocked.wait_for_selector("#intro", state="detached", timeout=5000)
        blocked.click("#photo-add")
        blocked.get_by_role("menuitem", name=re.compile("^Camera")).click()
        blocked.locator(".cam-status button").first.wait_for(timeout=4000)
        check("website: a blocked camera explains how to allow it and offers the gallery",
              "Camera access is blocked" in blocked.locator(".cam-status").inner_text()
              and blocked.get_by_role("button", name="Choose from gallery", exact=True).count() == 1)
        blocked.keyboard.press("Escape")
        check("website: Escape closes the camera", blocked.locator(".camera").count() == 0 and blocked.evaluate("document.activeElement.id") == "photo-add")
        blocked.close()

        load_sample_and_find(page)
        go(page, page.locator(".rcard h3 a").first.get_attribute("href"))
        page.get_by_role("button", name="Suggest swaps for what I'm missing").click()
        page.wait_for_selector(".ai-out", timeout=6000)
        check("website: kitchen helper shows the answer", "vinegar" in page.locator(".ai-out").inner_text())
        page.route(base + "/api/ai", lambda r: r.fulfill(status=503, content_type="application/json", body='{"error":"not_configured"}'))
        go(page, "#/find")
        page.locator("#photo-gallery").set_input_files(img_b)
        page.locator(".photo-chip.error").wait_for(timeout=5000)
        check("website: a site without the key explains politely", "isn't available on this copy" in note(), note())
        page.unroute(base + "/api/ai")
        page.locator(".photo-chip .retry").click()
        page.locator(".photo-chip.done").wait_for(timeout=5000)
        check("website: a photo that failed can be retried", "tomato" in chips())
        page.wait_for_timeout(400)   # new chips finish their pop-in before sizes are measured
        layout_ok(page, "1280 website with photos")
        mobile_photos(browser, base)
        resp = page.goto(base + "/no-such-page")
        check("website: unknown paths show the 404 page", resp.status == 404 and "isn't on the menu" in page.inner_text("body"))
        page.goto(base + "/#/find")
        page.wait_for_timeout(500)
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector("main h1", timeout=5000)
        load_sample_and_find(page)
        check("website: works offline after the first visit", page.locator(".rcard").count() == 5)
        ctx.close()
    finally:
        proc.terminate()
        proc.wait(timeout=5)
        fake.shutdown()


def latency(browser):
    ctx = browser.new_context()
    ctx.set_offline(True)
    page = ctx.new_page()
    watch(page, "latency")
    page.goto(INDEX.as_uri() + "?nointro#/find")
    page.wait_for_timeout(200)
    times = page.evaluate("""(pantries) => {
        const idx = CC.app.db.index, out = {};
        for (const p of pantries) { CCRecommender.recommend(idx, p); }
        // performance.now() is coarsened to 0.1 ms in normal pages, so time batches of 20 calls.
        for (const p of pantries) {
          const t = [];
          for (let i = 0; i < 15; i++) {
            const a = performance.now();
            for (let j = 0; j < 20; j++) CCRecommender.recommend(idx, p);
            t.push((performance.now() - a) / 20);
          }
          out[p.id] = t;
        }
        return out; }""", PANTRIES)
    allt = [x for v in times.values() for x in v]
    per = {k: round(statistics.median(v), 3) for k, v in times.items()}
    med = statistics.median(allt)
    results["latency_ms"] = {"median_all": round(med, 3), "p95": round(sorted(allt)[int(0.95 * len(allt)) - 1], 3), "per_pantry_median": per, "batches": len(allt), "calls_per_batch": 20}
    check("median browser latency under 50 ms", med < 50, f"{med:.2f} ms")
    ctx.close()


def http_server_smoke(browser):
    port = free_port()
    proc = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"], cwd=str(ROOT),
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        base = f"http://127.0.0.1:{port}"
        watch(page, "http.server", allow_hosts=(base,))
        page.goto(base + "/app/index.html#/find")
        page.wait_for_timeout(1800)
        load_sample_and_find(page)
        check("http.server: app loads and returns five results", page.locator(".rcard").count() == 5)
        ctx.close()
    finally:
        proc.terminate()
        proc.wait(timeout=5)


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    for old in SHOTS.glob("*.png"):
        old.unlink()
    with sync_playwright() as p:
        # Fake camera and auto-accepted permission prompt, for the in-app camera checks.
        args = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]
        browser = p.chromium.launch(executable_path=CHROME, args=args) if CHROME else p.chromium.launch(args=args)
        for vp, size in VIEWPORTS.items():
            run_viewport(browser, vp, size)
        empty_states(browser)
        keyboard_and_motion(browser)
        web_site(browser)
        latency(browser)
        http_server_smoke(browser)
        browser.close()
    check("no console errors, page errors or unhandled rejections", not results["errors"], "; ".join(results["errors"][:5]))
    check("no network requests outside the page's own site", not results["requests"], "; ".join(results["requests"][:5]))
    passed = sum(c["ok"] for c in results["checks"])
    results["summary"] = {"passed": passed, "total": len(results["checks"])}
    OUT.write_text(json.dumps(results, indent=2))
    print(f"\n{passed}/{len(results['checks'])} checks passed; {len(results['screenshots'])} screenshots")
    return 0 if passed == len(results["checks"]) else 1


if __name__ == "__main__":
    sys.exit(main())
