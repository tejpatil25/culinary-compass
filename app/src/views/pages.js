/* Cookbook, shopping list, settings and about screens. */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon, ill, divider, fmtTime, listText } = CC.util;

  function empty(root, illName, title, text, actionHref, actionLabel) {
    root.append(h("section", { class: "empty panel" }, ill(illName),
      h("h1", { id: "page-title", tabindex: "-1" }, title), h("p", {}, text),
      h("a", { class: "btn primary", href: actionHref }, actionLabel)));
  }

  // ---------------------------------------------------------------- cookbook
  function cookbook(root, db) {
    const st = CC.store.get();
    const fileInput = h("input", { type: "file", accept: "application/json,.json", class: "sr-only", tabindex: "-1", id: "import-file" });
    const status = h("p", { class: "note-live", "aria-live": "polite" });
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      try {
        const res = CC.store.importCookbook(db, JSON.parse(await file.text()));
        CC.util.toast("Imported: " + res.added + " new, " + res.updated + " notes updated" + (res.skipped ? ", " + res.skipped + " skipped" : ""));
        CC.app.render();
      } catch (e) {
        status.classList.add("warn");
        status.textContent = (e && e.message && !/JSON/.test(e.message)) ? e.message : "That file isn't a Culinary Compass cookbook export.";
      }
    });
    const tools = h("div", { class: "row" },
      h("button", { type: "button", class: "btn small", disabled: !st.cookbook.length, onclick: () => {
        CC.util.downloadJSON("culinary-compass-cookbook.json", CC.store.exportCookbook(db));
        CC.util.toast("Cookbook exported as JSON");
      } }, icon("download"), "Export JSON"),
      h("button", { type: "button", class: "btn small", onclick: () => fileInput.click() }, icon("upload"), "Import JSON"),
      fileInput);

    if (!st.cookbook.length) {
      empty(root, "chef-hat", "Your cookbook is empty", "Save a recipe from your results and it will wait here with your notes. You can also import a cookbook you exported earlier.", "#/find", "Find recipes");
      root.querySelector(".empty").append(h("div", { class: "row", style: "justify-content:center;margin-top:12px" }, tools), status);
      return;
    }
    const items = st.cookbook.map((c) => {
      const r = CC.db.recipeById(db, c.id);
      if (!r) return null;
      const noteId = "note-" + c.id;
      let timer = null;
      const ta = h("textarea", { id: noteId, placeholder: "Your notes: what you changed, who liked it…",
        oninput: () => { window.clearTimeout(timer); timer = window.setTimeout(() => { CC.store.setNote(c.id, ta.value); saved.textContent = "Note saved"; }, 400); } });
      ta.value = c.note || "";
      const saved = h("span", { class: "small muted", "aria-live": "polite" });
      return h("article", { class: "panel book-item" },
        h("div", { class: "row", style: "justify-content:space-between" },
          h("div", {}, h("h3", { style: "margin:0" }, h("a", { href: "#/recipe/" + r.id, style: "color:inherit" }, r.name)),
            h("div", { class: "meta" }, h("span", {}, r.cuisine), h("span", {}, icon("clock"), fmtTime(r.time_min)), h("span", { class: "tag diet-" + r.diet }, r.diet))),
          h("button", { type: "button", class: "icon-btn", "aria-label": "Remove " + r.name + " from cookbook", onclick: () => { CC.store.toggleSaved(r.id); CC.util.toast("Removed " + r.name); CC.app.render(); } }, icon("trash"))),
        h("label", { for: noteId, class: "field" }, "Notes"), ta, saved);
    }).filter(Boolean);

    const picks = CC.smart.suggestions(db, st.cookbook.map((c) => c.id), { k: 4, diet: st.filters.diet });
    root.append(
      h("h1", { id: "page-title", tabindex: "-1" }, "Your cookbook"), divider(),
      h("div", { class: "row", style: "justify-content:space-between;margin-bottom:14px" },
        h("p", { class: "muted", style: "margin:0" }, st.cookbook.length + " saved " + (st.cookbook.length === 1 ? "recipe" : "recipes") + ". Stored in this browser."), tools),
      status,
      h("div", { class: "book" }, items),
      picks.length ? h("section", { class: "panel", style: "margin-top:18px", "aria-labelledby": "smart-h" },
        h("h2", { id: "smart-h" }, "Smart suggestions"),
        h("p", { class: "hint", style: "margin-top:0" }, "Similar cuisines and ingredients to what you saved, worked out on this device."),
        h("div", { class: "suggest-row" }, picks.map((p) => h("div", { class: "mini-card" },
          h("div", {}, h("div", { class: "t" }, p.name), h("div", { class: "why" }, p.cuisine + " · similar to " + p.because)),
          h("a", { class: "btn small", href: "#/recipe/" + p.id }, "Open"))))) : null);
  }

  // ---------------------------------------------------------------- shopping list
  function shopping(root, db) {
    const st = CC.store.get();
    if (!st.list.length) {
      empty(root, "spice-shaker", "Nothing to buy yet", "Open a recipe or a result card and tap “Add missing to list”. Items from several recipes are combined here.", "#/find", "Find recipes");
      return;
    }
    const groups = CC.store.groupedList(db);
    const text = () => {
      const lines = ["Culinary Compass shopping list"];
      for (const a of db.AISLE_ORDER) {
        const gs = groups.filter((g) => g.aisle === a && !g.checked);
        if (!gs.length) continue;
        lines.push("", a + ":");
        for (const g of gs) lines.push("- " + g.canonical + (g.amount ? " (" + g.amount + ")" : ""));
      }
      return lines.join("\n");
    };
    const copy = async () => { CC.util.toast(await CC.util.copyText(text()) ? "Copied. Paste it anywhere." : "Copy was blocked by the browser."); };
    const share = async () => {
      if (navigator.share) {
        try { await navigator.share({ title: "Shopping list", text: text() }); return; } catch (e) { if (e && e.name === "AbortError") return; }
      }
      await copy();
    };
    const sections = db.AISLE_ORDER.map((a) => {
      const gs = groups.filter((g) => g.aisle === a);
      if (!gs.length) return null;
      return h("section", { class: "aisle" }, h("h3", {}, a), h("ul", { class: "shop" }, gs.map((g) => {
        const id = "shop-" + g.canonical.replace(/[^a-z]/g, "-");
        return h("li", { class: g.checked ? "done" : "" },
          h("label", { for: id },
            h("input", { type: "checkbox", id, checked: g.checked, onchange: (e) => { CC.store.toggleItem(g.canonical, e.target.checked); CC.app.render(); } }),
            h("span", { class: "what" }, h("b", {}, g.canonical), g.amount ? " · " + g.amount : "", h("span", { class: "for" }, "For " + listText(g.recipes)))),
          h("button", { type: "button", class: "icon-btn", "aria-label": "Remove " + g.canonical, onclick: () => { CC.store.removeItem(g.canonical); CC.app.render(); } }, icon("x")));
      })));
    }).filter(Boolean);
    const left = groups.filter((g) => !g.checked).length;
    const nRecipes = new Set(st.list.map((x) => x.recipeName)).size;
    root.append(
      h("h1", { id: "page-title", tabindex: "-1" }, "Shopping list"), divider(),
      h("p", { class: "muted" }, left + " to buy, from " + nRecipes + (nRecipes === 1 ? " recipe" : " recipes") + ". Same ingredients are combined."),
      h("div", { class: "row", style: "margin-bottom:8px" },
        h("button", { type: "button", class: "btn primary small", onclick: copy }, icon("copy"), "Copy"),
        h("button", { type: "button", class: "btn small", onclick: share }, icon("share"), "Share"),
        h("button", { type: "button", class: "btn small", onclick: () => { CC.store.clearList(true); CC.app.render(); } }, icon("check"), "Clear ticked"),
        h("button", { type: "button", class: "btn small ghost", onclick: () => { CC.store.clearList(false); CC.app.render(); CC.util.toast("List cleared"); } }, icon("trash"), "Clear all")),
      h("div", { class: "panel" }, sections));
  }

  // ---------------------------------------------------------------- settings
  function settings(root, db) {
    const s = CC.store.get().settings;
    const themeVals = { system: "Match my device", light: "Light", dark: "Dark" };
    const theme = h("fieldset", {}, h("legend", {}, "Theme"), h("div", { class: "pills" }, Object.entries(themeVals).map(([v, l]) =>
      h("label", { class: "pill" }, h("input", { type: "radio", name: "theme", value: v, checked: s.theme === v,
        onchange: () => { CC.store.update((x) => { x.settings.theme = v; }); CC.app.applyTheme(); } }), h("span", {}, l)))));
    const intro = h("input", { type: "checkbox", id: "intro-toggle", checked: s.intro, onchange: () => CC.store.update((x) => { x.settings.intro = intro.checked; }) });

    let confirmArmed = false;
    const clearBtn = h("button", { type: "button", class: "btn danger", onclick: () => {
      if (!confirmArmed) { confirmArmed = true; clearBtn.replaceChildren(icon("trash"), "Tap again to delete everything"); clearMsg.textContent = "This removes your pantry, cookbook, notes, shopping list and settings from this browser."; return; }
      CC.store.clearAll(); CC.app.applyTheme(); CC.util.toast("All data cleared"); CC.app.go("#/find");
    } }, icon("trash"), "Clear all data");
    const clearMsg = h("p", { class: "note-live warn", "aria-live": "polite" });

    root.append(h("h1", { id: "page-title", tabindex: "-1" }, "Settings"), divider(),
      h("div", { class: "settings-grid" },
        h("section", { class: "panel", "aria-labelledby": "look-h" }, h("h2", { id: "look-h" }, "Look and feel"), theme,
          h("label", { class: "switch", for: "intro-toggle" }, intro, h("span", { class: "track", "aria-hidden": "true" }), h("span", {}, "Play the compass intro when the app opens")),
          h("p", { class: "hint" }, "Animations are skipped automatically if your device asks for reduced motion.")),
        h("section", { class: "panel", "aria-labelledby": "basics-h" }, h("h2", { id: "basics-h" }, "Pantry basics"),
          h("p", { class: "small" }, "These are assumed in every kitchen, so they never show as missing:"),
          h("p", { class: "small muted" }, listText(db.data.meta.staples))),
        h("section", { class: "panel", "aria-labelledby": "data-h" }, h("h2", { id: "data-h" }, "Your data"),
          h("p", { class: "small" }, "Your pantry, cookbook, notes and settings stay in this browser. A photo you scan is used only to read the ingredients and isn't stored."),
          clearBtn, clearMsg)));
  }

  // ---------------------------------------------------------------- about
  function about(root) {
    root.append(h("section", { class: "about" },
      h("h1", { id: "page-title", tabindex: "-1" }, "About Culinary Compass"), divider(),
      h("section", { class: "panel", "aria-labelledby": "why-h" }, h("h2", { id: "why-h" }, "Why it exists"),
        h("p", {}, "Every evening the same question comes up: what should I cook tonight? Culinary Compass answers it with what you already have."),
        h("p", {}, "Add your ingredients or snap a photo of your fridge, choose your diet and how much time you have, and it points you to five dishes you can make right now, with anything you're missing listed for you."),
        h("p", {}, "Less food wasted, fewer last-minute takeaway orders and more home-cooked meals, without the guesswork.")),
      h("section", { class: "panel", "aria-labelledby": "credits-h" }, h("h2", { id: "credits-h" }, "Credits"),
        h("p", { class: "names" }, "Tejal Patil", h("br"), "Divya Kulkarni"))));
  }

  CC.views = CC.views || {};
  Object.assign(CC.views, { cookbook: { render: cookbook }, list: { render: shopping }, settings: { render: settings }, about: { render: about } });
})();
