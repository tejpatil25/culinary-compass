/* Results: compass spin, five flip cards with match ring and score explanation. */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon, ill, divider, listText, fmtTime, cap } = CC.util;

  function compassSvg(cls) {
    const wrap = document.createElement("span");
    wrap.innerHTML =
      '<svg class="' + cls + '" viewBox="0 0 100 100" aria-hidden="true">' +
      '<circle cx="50" cy="50" r="44" fill="var(--surface)" stroke="var(--brown)" stroke-width="3"/>' +
      '<circle cx="50" cy="50" r="36" fill="none" stroke="var(--line)" stroke-width="2" stroke-dasharray="2 5"/>' +
      '<path d="M50 9v8M50 83v8M9 50h8M83 50h8" stroke="var(--brown)" stroke-width="3" stroke-linecap="round"/>' +
      '<g class="needle"><path d="M50 16 L58 50 L42 50 Z" fill="#CB2127" stroke="#51271D" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M50 84 L58 50 L42 50 Z" fill="#F8A41C" stroke="#51271D" stroke-width="2" stroke-linejoin="round"/></g>' +
      '<circle cx="50" cy="50" r="5" fill="#51271D"/></svg>';
    return wrap.firstChild;
  }

  function ring(score) {
    const r = 34, c = 2 * Math.PI * r;
    const pct = Math.round(score * 100);
    const wrap = h("div", { class: "ring", role: "img", "aria-label": pct + " percent match" });
    wrap.innerHTML = '<svg viewBox="0 0 84 84"><circle class="track" cx="42" cy="42" r="' + r + '"/>' +
      '<circle class="val" cx="42" cy="42" r="' + r + '" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + c.toFixed(2) + '"/></svg>';
    const num = h("div", { class: "num", "aria-hidden": "true" }, h("span", { class: "n" }, "0%"), h("small", {}, "match"));
    wrap.append(num);
    wrap._animate = () => {
      const val = wrap.querySelector(".val");
      val.style.strokeDashoffset = (c * (1 - score)).toFixed(2);
      const n = num.querySelector(".n");
      if (CC.util.prefersReducedMotion()) { n.textContent = pct + "%"; return; }
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 280);
        n.textContent = Math.round(pct * (1 - Math.pow(1 - k, 3))) + "%";
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    return wrap;
  }

  function scoreBar(res, weights) {
    const parts = res.parts;
    const seg = (cls, v) => h("span", { class: cls, style: "width:" + (v * 100).toFixed(1) + "%" });
    return h("div", { class: "why" },
      h("div", { class: "bar", role: "img", "aria-label": "Score parts: similarity " + Math.round(parts.sim * 100) + ", coverage " + Math.round(parts.cov * 100) + ", occasion " + Math.round(parts.occ * 100) + " out of 100" },
        seg("s1", parts.sim), seg("s2", parts.cov), seg("s3", parts.occ)),
      h("div", { class: "legend", "aria-hidden": "true" },
        h("span", {}, h("i", { style: "background:var(--brown)" }), "Similarity " + Math.round(parts.sim * 100)),
        h("span", {}, h("i", { style: "background:var(--olive)" }), "Coverage " + Math.round(parts.cov * 100)),
        weights.occ > 0 ? h("span", {}, h("i", { style: "background:var(--saffron)" }), "Occasion " + Math.round(parts.occ * 100)) : null));
  }

  function subsFor(db, name, pantrySet) {
    const list = db.subs.get(name) || [];
    const own = list.find((s) => pantrySet.has(s.substitute) && s.substitute !== name);
    const pick = own || list.find((s) => s.substitute !== name);
    if (!pick) return null;
    return { own: Boolean(own), text: own ? "you have " + pick.substitute + ", use it" : "or try " + pick.substitute };
  }

  function card(db, res, n, out, pantrySet) {
    const recipe = CC.db.recipeById(db, res.id);
    const w = out.weights;
    const saved = CC.store.isSaved(res.id);
    const el = h("article", { class: "rcard" + (n === 0 ? " top" : ""), "aria-labelledby": "rc-" + res.id });
    const inner = h("div", { class: "inner" });
    const r = ring(res.score);
    const flipBtns = [];
    const flip = () => {
      const on = !el.classList.contains("flipped");
      el.classList.toggle("flipped", on);
      front.inert = on; back.inert = !on;
      front.setAttribute("aria-hidden", on ? "true" : "false");
      back.setAttribute("aria-hidden", on ? "false" : "true");
      flipBtns.forEach((b) => b.setAttribute("aria-pressed", on ? "true" : "false"));
      (on ? back : front).querySelector("h3").focus();
    };
    const mkFlip = (label, aria) => {
      const b = h("button", { type: "button", class: "btn small", "aria-pressed": "false", "aria-label": aria, onclick: flip }, icon("flip"), label);
      flipBtns.push(b);
      return b;
    };
    const saveBtn = h("button", {
      type: "button", class: "icon-btn", "aria-pressed": saved ? "true" : "false",
      "aria-label": "Save " + recipe.name + " to cookbook",
      onclick: () => {
        const on = CC.store.toggleSaved(res.id);
        saveBtn.setAttribute("aria-pressed", on ? "true" : "false");
        saveBtn.replaceChildren(icon(on ? "bookmarkFill" : "bookmark"));
        CC.util.toast(on ? "Saved to your cookbook" : "Removed from your cookbook");
      },
    }, icon(saved ? "bookmarkFill" : "bookmark"));
    const addList = () => {
      const added = CC.store.addMissing(db, recipe, res.missing);
      CC.util.toast(res.missing.length ? (added ? "Added " + added + " to your shopping list" : "Already on your shopping list") : "Nothing missing for this one");
    };

    const front = h("div", { class: "face front" },
      h("div", { class: "head" },
        h("div", {},
          h("div", { class: "rank" }, out.status === "no_match" ? "Easy pick " + (n + 1) : n === 0 ? "Top match" : "#" + (n + 1)),
          h("h3", { id: "rc-" + res.id, tabindex: "-1" }, h("a", { href: "#/recipe/" + res.id, style: "color:inherit;text-decoration:none" }, recipe.name))),
        r),
      h("div", { class: "meta" },
        h("span", {}, recipe.cuisine), h("span", {}, icon("clock"), fmtTime(recipe.time_min)),
        h("span", {}, cap(recipe.method)), h("span", { class: "tag diet-" + recipe.diet }, recipe.diet)),
      h("p", { class: "have" }, h("b", {}, "You have: "), res.matched.length ? listText(res.matched) : "none of the core items"),
      h("p", { class: "need" }, h("b", {}, "Missing: "), res.missing.length ? listText(res.missing, 4) : "nothing. Cook it now."),
      h("p", { class: "extra" }, "About " + recipe.nutrition.kcal + " kcal a serving (estimate)" + (recipe.occasions.length ? " · Good for " + recipe.occasions.slice(0, 2).join(", ").toLowerCase() : "")),
      scoreBar(res, w),
      h("div", { class: "card-actions" },
        h("a", { class: "btn primary small", href: "#/recipe/" + res.id }, "View recipe"),
        mkFlip("Flip", "Flip card: missing ingredients and score for " + recipe.name), saveBtn,
        h("button", { type: "button", class: "icon-btn", "aria-label": "Add missing ingredients for " + recipe.name + " to shopping list", onclick: addList }, icon("cart"))));

    const occLabel = out.weights.occ > 0 ? (res.occ ? "Yes" : "No") : "Not set";
    const back = h("div", { class: "face back", "aria-hidden": "true" },
      h("h3", { tabindex: "-1" }, res.missing.length ? "Missing for " + recipe.name : "You have everything"),
      res.missing.length ? h("ul", { class: "missing-list" }, res.missing.map((m) => {
        const tip = subsFor(db, m, pantrySet);
        return h("li", {}, h("b", {}, m), tip ? [" · ", h("span", { class: "sub" + (tip.own ? " own" : "") }, tip.text)] : null);
      })) : h("p", {}, "Every core ingredient is in your pantry. Basics like salt and oil are assumed."),
      h("table", { class: "score-table" },
        h("caption", { class: "sr-only" }, "How the match score was calculated"),
        h("tbody", {},
          h("tr", {}, h("td", {}, "Ingredient similarity (TF-IDF) " + res.sim.toFixed(2) + " × " + w.sim.toFixed(2)), h("td", {}, res.parts.sim.toFixed(2))),
          h("tr", {}, h("td", {}, "Coverage " + res.matched.length + "/" + (res.matched.length + res.missing.length) + " × " + w.cov.toFixed(2)), h("td", {}, res.parts.cov.toFixed(2))),
          h("tr", {}, h("td", {}, "Occasion bonus (" + occLabel + ") × " + w.occ.toFixed(2)), h("td", {}, res.parts.occ.toFixed(2))),
          h("tr", {}, h("td", {}, h("b", {}, "Match")), h("td", {}, Math.round(res.score * 100) + "%")))),
      h("div", { class: "card-actions" },
        h("button", { type: "button", class: "btn small", onclick: addList }, icon("cart"), "Add missing to list"),
        mkFlip("Flip back", "Flip back to the front of " + recipe.name)));
    back.inert = true;
    inner.append(front, back);
    el.append(inner);
    el._ring = r;
    return el;
  }

  function render(root, db, opts) {
    const st = CC.store.get();
    if (!st.pantry.length) {
      root.append(h("section", { class: "empty panel" }, ill("pan-egg"),
        h("h1", { id: "page-title", tabindex: "-1" }, "Your pan is empty"),
        h("p", {}, "Add a few ingredients you have, and the compass will point you to dinner."),
        h("a", { class: "btn primary", href: "#/find" }, "Add ingredients")));
      return;
    }
    const out = CC.app.runQuery();
    CC.app.lastOut = out;
    const pantrySet = new Set(out.pantry);
    const f = st.filters;
    const bits = [f.diet, f.occasion || null, f.maxTime >= 120 ? "any time" : "up to " + f.maxTime + " min", f.method ? f.method : null].filter(Boolean);
    const title = out.status === "ok" ? "Five dishes for tonight" : out.status === "relaxed" ? "Five dishes, one filter loosened" : "Nothing matched, here are five easy ones";
    const comp = compassSvg("compass-mini");

    const head = h("div", { class: "results-head" }, comp,
      h("div", { class: "summary" },
        h("h1", { id: "page-title", tabindex: "-1", style: "margin:0" }, title),
        h("p", { class: "muted" }, "From " + (out.pantry.length ? listText(out.pantry, 6) : "your list") + " · " + bits.join(" · ")),
      ),
      h("a", { class: "btn", href: "#/find" }, icon("left"), "Edit ingredients"));

    const notes = [];
    if (out.corrections.length) {
      const fuzzy = out.corrections.filter((c) => c.kind === "fuzzy");
      const syn = out.corrections.filter((c) => c.kind !== "fuzzy");
      const parts = [];
      if (fuzzy.length) parts.push("Fixed typos: " + fuzzy.map((c) => "“" + c.input + "” → " + c.canonical).join(", ") + ".");
      if (syn.length) parts.push("Read " + syn.map((c) => "“" + c.input + "” as " + c.canonical).join(", ") + ".");
      notes.push(h("p", { class: "small muted" }, parts.join(" ")));
    }
    if (out.unknown.length) notes.push(h("p", { class: "small muted" }, "Not in any recipe yet: " + listText(out.unknown) + "."));

    let notice = null;
    if (out.status === "relaxed") {
      const action = out.relaxed.filter === "time"
        ? h("button", { type: "button", class: "btn primary small", onclick: () => { CC.store.update((s) => { s.filters.maxTime = Math.min(120, Math.ceil(out.relaxed.to / 5) * 5); }); CC.app.render(); } }, "Allow " + fmtTime(out.relaxed.to))
        : h("button", { type: "button", class: "btn primary small", onclick: () => { CC.store.update((s) => { s.filters.method = ""; }); CC.app.render(); } }, "Set method to Any");
      notice = h("div", { class: "notice", role: "status" }, ill("rolling-pin"),
        h("div", { class: "body" }, h("p", {}, h("b", {}, "Relax one filter. "), out.suggestion), action));
    } else if (out.status === "no_match") {
      notice = h("div", { class: "notice", role: "status" }, ill("pan-egg"),
        h("div", { class: "body" }, h("p", {}, h("b", {}, "No recipe uses these ingredients. "), out.suggestion),
          h("a", { class: "btn primary small", href: "#/find" }, "Change ingredients")));
    }

    const cards = h("div", { class: "cards" });
    const els = out.results.map((res, n) => card(db, res, n, out, pantrySet));
    els.forEach((e) => cards.append(e));

    const allMissing = h("div", { class: "cta-row", style: "margin-top:18px" },
      h("button", { type: "button", class: "btn", onclick: () => {
        let added = 0;
        for (const res of out.results) added += CC.store.addMissing(db, CC.db.recipeById(db, res.id), res.missing);
        CC.util.toast(added ? "Added " + added + " items to your shopping list" : "Your list already has everything");
      } }, icon("cart"), "Add everything missing to my list"),
      h("a", { class: "btn ghost", href: "#/list" }, "Open shopping list"));

    root.append(head, divider(), ...notes, notice || "", cards, allMissing);

    const reveal = () => {
      els.forEach((e, n) => window.setTimeout(() => { e.classList.add("in"); e._ring._animate(); }, CC.util.prefersReducedMotion() ? 0 : n * 70));
      CC.util.announce(title + ". Top match: " + (out.results[0] ? out.results[0].name + ", " + Math.round(out.results[0].score * 100) + " percent." : "none."));
    };
    if (opts && opts.spin && !CC.util.prefersReducedMotion() && els.length) {
      // Point the needle at the top match card after three full turns.
      requestAnimationFrame(() => {
        const a = comp.getBoundingClientRect(), b = els[0].getBoundingClientRect();
        const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
        const angle = Math.atan2(dx, -dy) * 180 / Math.PI;
        comp.style.setProperty("--settle", (1080 + angle).toFixed(1) + "deg");
        comp.classList.add("spin");
        window.setTimeout(reveal, 900);
      });
    } else {
      reveal();
    }
  }

  CC.views = CC.views || {};
  CC.views.results = { render, compassSvg };
})();
