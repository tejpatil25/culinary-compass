/* Shared helpers: DOM builder, icons, formatting, storage, announcements. */
(function () {
  "use strict";
  const CC = (window.CC = window.CC || {});

  /** h("div", {class: "x", onclick: fn}, child, "text"): text is always set as text, never HTML. */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k === "html") el.innerHTML = v; // only ever used with static icon markup
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, String(v));
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  // 24px line icons drawn for this app (no icon font, no emoji).
  const ICON_PATHS = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    book: '<path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10.5"/>',
    bookmark: '<path d="M7 4h10v16l-5-3.5L7 20z"/>',
    bookmarkFill: '<path d="M7 4h10v16l-5-3.5L7 20z" fill="currentColor"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.6M12 18.6v2.6M4.2 6.5l2.2 1.3M17.6 16.2l2.2 1.3M4.2 17.5l2.2-1.3M17.6 7.8l2.2-1.3"/><circle cx="12" cy="12" r="7"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    flip: '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2"/><path d="M20 4v4h-4M4 20v-4h4"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    cart: '<path d="M3.5 5h2.5l2 10h10l2-7H7"/><circle cx="9.5" cy="19" r="1.3"/><circle cx="16.5" cy="19" r="1.3"/>',
    leaf: '<path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14"/><path d="M5 19l7-7"/>',
    camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 15.5l-4.5-4.5-8.5 8"/>',
    share: '<circle cx="6" cy="12" r="2.3"/><circle cx="17.5" cy="6" r="2.3"/><circle cx="17.5" cy="18" r="2.3"/><path d="M8 11l7.5-4M8 13l7.5 4"/>',
    copy: '<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M5 15V5.5A1.5 1.5 0 0 1 6.5 4H15"/>',
    download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
    upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    pause: '<path d="M8 5.5v13M16 5.5v13"/>',
    reset: '<path d="M5 12a7 7 0 1 0 2-5"/><path d="M5 4v4h4"/>',
    left: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
    right: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
    moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
    trash: '<path d="M4.5 7h15M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/>',
    pot: '<path d="M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M2 10h2M20 10h2M9 6c0-1 1-1.5 1-2.5M13 6c0-1 1-1.5 1-2.5"/>',
    spark: '<path d="M12 3.5l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8z"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    users: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.6-3 2.9-4.6 5.5-4.6s4.9 1.6 5.5 4.6"/><circle cx="17" cy="9.5" r="2.5"/><path d="M16 14.6c2.3.1 3.9 1.6 4.4 4.4"/>',
    wifiOff: '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 4-2.3M19 12.5a10 10 0 0 0-3.5-2.1M2 8.8a15 15 0 0 1 4.7-2.9M22 8.8A15 15 0 0 0 11 5"/><circle cx="12" cy="19.5" r=".8"/>',
  };
  function icon(name, cls) {
    const span = document.createElement("span");
    span.className = "ico" + (cls ? " " + cls : "");
    span.setAttribute("aria-hidden", "true");
    span.style.display = "inline-flex";
    span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
      'stroke-linecap="round" stroke-linejoin="round">' + (ICON_PATHS[name] || "") + "</svg>";
    return span;
  }
  /** A hand-drawn illustration from the inline sprite (#ill-<name>). */
  function ill(name, cls) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "ill " + (cls || ""));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#ill-" + name);
    svg.appendChild(use);
    return svg;
  }
  function divider() {
    const span = document.createElement("span");
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = '<svg class="divider" viewBox="0 0 180 12"><path d="M2 7 C 20 2, 34 11, 52 6 S 86 2, 104 7 S 140 11, 158 5 S 172 6, 178 7"/></svg>';
    return span.firstChild;
  }

  // ---- quantities ----
  const FRAC = [[0.25, "¼"], [0.333, "⅓"], [0.5, "½"], [0.667, "⅔"], [0.75, "¾"]];
  function fmtNum(x) {
    if (x === null || x === undefined) return "";
    const whole = Math.floor(x + 1e-9);
    const rest = x - whole;
    if (rest < 0.06) return String(whole || (x > 0 ? "a little" : "0"));
    if (rest > 0.94) return String(whole + 1);
    let best = FRAC[0];
    for (const f of FRAC) if (Math.abs(f[0] - rest) < Math.abs(best[0] - rest)) best = f;
    if (Math.abs(best[0] - rest) < 0.07) return (whole ? whole : "") + best[1];
    return (Math.round(x * 10) / 10).toString();
  }
  const UNIT_LABEL = { g: "g", kg: "kg", ml: "ml", l: "litre", cup: "cup", tbsp: "tbsp", tsp: "tsp",
    pinch: "pinch", handful: "handful", bunch: "bunch", inch: "inch", clove: "clove", can: "can",
    scoop: "scoop", pack: "pack", slice: "slice", piece: "piece", stalk: "stalk", sheet: "sheet",
    head: "head", sprig: "sprig", few: "a few" };
  function fmtQty(ing, factor) {
    if (ing.qty === null || ing.qty === undefined) return ing.unit === "few" ? "a few" : "";
    const f = factor || 1;
    let q = fmtNum(ing.qty * f);
    if (ing.qty_max) q += "–" + fmtNum(ing.qty_max * f);
    let u = UNIT_LABEL[ing.unit] || "";
    const n = ing.qty * f;
    if (u && n > 1 && ["cup", "clove", "can", "scoop", "pack", "slice", "piece", "stalk", "sheet", "head", "sprig", "handful", "bunch"].includes(ing.unit)) u += ing.unit === "bunch" ? "es" : "s";
    if (ing.unit === "l" && n !== 1) u = "litres";
    if (ing.unit === "inch" && n > 1) u = "inches";
    return (q + (u ? (["g", "kg", "ml"].includes(ing.unit) ? "" : " ") + u : "")).trim();
  }
  function fmtTime(min) {
    if (min < 60) return min + " min";
    const hr = Math.floor(min / 60), m = min % 60;
    return hr + " hr" + (m ? " " + m + " min" : "");
  }
  function fmtClock(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60), r = s % 60;
    return (m >= 60 ? Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0") : m) + ":" + String(r).padStart(2, "0");
  }
  const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  function listText(arr, max) {
    const a = max && arr.length > max ? arr.slice(0, max).concat(["+" + (arr.length - max) + " more"]) : arr;
    if (a.length <= 1) return a.join("");
    return a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
  }

  // ---- storage that never throws (file:// and private modes can block it) ----
  const memory = {};
  const storage = {
    get(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return key in memory ? memory[key] : fallback;
      }
    },
    set(key, value) {
      memory[key] = value;
      try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    },
    remove(key) {
      delete memory[key];
      try { window.localStorage.removeItem(key); } catch (e) { /* storage unavailable */ }
    },
  };

  // ---- live announcements and toasts ----
  function announce(msg) {
    const live = document.getElementById("live");
    if (!live) return;
    live.textContent = "";
    window.setTimeout(() => { live.textContent = msg; }, 30);
  }
  let toastTimer = null;
  function toast(msg) {
    let el = document.getElementById("toast");
    if (!el) { el = h("div", { id: "toast", class: "toast", role: "status" }); document.body.append(el); }
    el.textContent = msg;
    el.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { el.hidden = true; }, 2600);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* fall back below */ }
    const ta = h("textarea", { style: "position:fixed;left:-9999px;top:0", "aria-hidden": "true" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  function downloadJSON(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const prefersReducedMotion = () =>
    document.documentElement.classList.contains("reduce-motion") ||
    (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  CC.util = { h, icon, ill, divider, fmtNum, fmtQty, fmtTime, fmtClock, cap, listText, storage,
    announce, toast, copyText, downloadJSON, prefersReducedMotion };
})();
