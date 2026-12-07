/* App shell: boot, hash router, theme, intro animation, navigation. */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon } = CC.util;
  let db = null;
  let pendingOpts = {};

  const ROUTES = [
    { re: /^#\/find$/, view: "find", title: "Find recipes" },
    { re: /^#\/results$/, view: "results", title: "Results" },
    { re: /^#\/recipe\/([a-z0-9]+)$/, view: "recipe", title: "Recipe", param: "id" },
    { re: /^#\/cookbook$/, view: "cookbook", title: "Cookbook" },
    { re: /^#\/list$/, view: "list", title: "Shopping list" },
    { re: /^#\/settings$/, view: "settings", title: "Settings" },
    { re: /^#\/about$/, view: "about", title: "About" },
  ];
  const NAV = [
    { href: "#/find", label: "Find", icon: "search", match: ["find", "results", "recipe"] },
    { href: "#/cookbook", label: "Cookbook", icon: "book", match: ["cookbook"], count: () => CC.store.get().cookbook.length },
    { href: "#/list", label: "List", icon: "cart", match: ["list"], count: () => new Set(CC.store.get().list.filter((x) => !x.checked).map((x) => x.canonical)).size },
    { href: "#/settings", label: "Settings", icon: "gear", match: ["settings"] },
    { href: "#/about", label: "About", icon: "info", match: ["about"] },
  ];

  /** Builds recommender options from the stored pantry and filters. */
  function runQuery() {
    const st = CC.store.get();
    const f = st.filters;
    return window.CCRecommender.recommend(db.index, {
      pantry: st.pantry.map((p) => p.canonical || p.text),
      expiring: st.pantry.filter((p) => p.expiring && p.canonical).map((p) => p.canonical),
      leftover: Boolean(f.leftover),
      diet: f.diet || null,
      occasion: f.occasion || null,
      max_time: f.maxTime >= 120 ? null : Number(f.maxTime),
      method: f.method || null,
      exclude: st.exclude.map((x) => x.canonical || x.text),
    });
  }

  function applyTheme() {
    const pref = CC.store.get().settings.theme;
    const dark = pref === "dark" || (pref === "system" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#1E1310" : "#F6EFEB");
  }

  function renderNav(view) {
    const ul = document.querySelector("nav.main ul");
    ul.textContent = "";
    for (const item of NAV) {
      const n = item.count ? item.count() : 0;
      const current = item.match.includes(view);
      ul.append(h("li", {}, h("a", { href: item.href, "aria-current": current ? "page" : null },
        icon(item.icon), h("span", {}, item.label),
        n ? h("span", { class: "badge", "aria-label": n + (item.label === "List" ? " items" : " saved") }, String(n)) : null)));
    }
  }

  function render() {
    const hash = location.hash || "#/find";
    let route = null, params = {};
    for (const r of ROUTES) {
      const m = hash.match(r.re);
      if (m) { route = r; if (r.param) params[r.param] = m[1]; break; }
    }
    if (!route) { location.replace("#/find"); return; }
    CC.views.cook.close();
    const main = document.getElementById("main");
    main.textContent = "";
    const opts = pendingOpts; pendingOpts = {};
    try {
      CC.views[route.view].render(main, db, Object.assign({}, params, opts));
    } catch (e) {
      main.textContent = "";
      main.append(h("section", { class: "empty panel" }, CC.util.ill("pan-egg"),
        h("h1", { id: "page-title", tabindex: "-1" }, "Something burnt"),
        h("p", {}, "This screen hit an error. Your saved data is safe."),
        h("a", { class: "btn primary", href: "#/find" }, "Back to search")));
      if (window.console) console.warn("Culinary Compass view error:", e);
    }
    renderNav(route.view);
    const page = main.querySelector("h1");
    document.title = (page ? page.textContent + " · " : "") + "Culinary Compass";
    return { route, page };
  }

  let lastHash = null;
  function onRoute() {
    const res = render();
    if (!res) return;
    if (lastHash !== null && lastHash !== location.hash) {
      window.scrollTo(0, 0);
      if (res.page) res.page.focus({ preventScroll: true });
    }
    lastHash = location.hash;
  }

  function go(hash, opts) {
    pendingOpts = opts || {};
    if (location.hash === hash) onRoute(); else location.hash = hash;
  }

  function intro() {
    const st = CC.store.get();
    const el = document.getElementById("intro");
    if (!el) return;
    const done = () => {
      if (el.classList.contains("out")) return;
      el.classList.add("out");
      window.setTimeout(() => { el.remove(); }, 300);
      document.removeEventListener("keydown", done);
    };
    if (!st.settings.intro || CC.util.prefersReducedMotion() || /[?&]nointro\b/.test(location.search)) { el.remove(); return; }
    el.hidden = false;
    el.addEventListener("click", done);
    document.addEventListener("keydown", done);
    window.setTimeout(done, 1500);
  }

  function boot() {
    CC.store.load();
    if (/[?&]reduce-motion\b/.test(location.search)) document.documentElement.classList.add("reduce-motion");
    applyTheme();
    if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", applyTheme);
    }
    db = CC.db.load();
    CC.store.onChange(() => renderNav(currentView()));
    window.addEventListener("hashchange", onRoute);
    if (!location.hash) history.replaceState(null, "", "#/find");
    intro();
    onRoute();
    window.addEventListener("unhandledrejection", (e) => { if (window.console) console.warn("Culinary Compass: unhandled", e.reason); e.preventDefault(); });
    // The website build caches itself so it still opens offline after the first visit.
    if (document.documentElement.dataset.web === "true" && "serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
    }
  }

  function currentView() {
    const hash = location.hash || "#/find";
    const r = ROUTES.find((x) => x.re.test(hash));
    return r ? r.view : "find";
  }

  CC.app = { boot, render: onRoute, go, runQuery, applyTheme, lastOut: null, get db() { return db; } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
