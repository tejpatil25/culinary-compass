/* Find screen: "What's in your fridge tonight?" */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon, ill, divider } = CC.util;
  const R = () => window.CCRecommender;
  let uid = 0;

  /** Chip input with combobox autocomplete and typo correction. kind: "pantry" | "exclude". */
  function chipInput(db, opts) {
    const id = "chips-" + (++uid);
    const listId = id + "-list";
    const noteId = id + "-note";
    const hintId = id + "-hint";
    const items = () => (opts.kind === "pantry" ? CC.store.get().pantry : CC.store.get().exclude);
    let active = -1, options = [];
    let shown = new Set();   // chips already on screen don't replay their pop-in animation

    const input = h("input", {
      id, class: "input", type: "text", autocomplete: "off", spellcheck: "false",
      role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": listId,
      "aria-describedby": hintId + " " + noteId, placeholder: opts.placeholder,
    });
    const listbox = h("ul", { id: listId, class: "listbox", role: "listbox", hidden: true, "aria-label": "Suggestions" });
    const note = h("p", { id: noteId, class: "note-live", "aria-live": "polite" });
    const box = h("div", { class: "chipbox" });

    function setNote(msg, warn) { note.textContent = msg || ""; note.classList.toggle("warn", Boolean(warn)); }

    function renderChips() {
      box.querySelectorAll(".chip").forEach((c) => c.remove());
      const leftover = CC.store.get().filters.leftover;
      const now = new Set();
      items().forEach((it, n) => {
        const name = it.canonical || it.text;
        const key = (it.family ? "no " : "") + name;
        now.add(key);
        const chip = h("span", {
          class: "chip" + (it.expiring && opts.kind === "pantry" ? " expiring" : "") +
            (!it.canonical && !it.family ? " unknown" : "") + (opts.kind === "exclude" ? " exclude" : ""),
          title: it.canonical && it.text && CC.util.cap(it.text) !== CC.util.cap(it.canonical) ? "You typed: " + it.text : (!it.canonical && !it.family ? "Not in any recipe yet, so it does not change the results" : ""),
        }, it.family ? "No " + name : name);
        if (opts.kind === "pantry" && leftover && it.canonical) {
          chip.append(h("button", {
            type: "button", class: "soon", "aria-pressed": it.expiring ? "true" : "false",
            "aria-label": "Use " + name + " soon", title: "Use soon: counts double",
            onclick: () => { CC.store.update(() => { it.expiring = !it.expiring; }); renderChips(); },
          }, icon("leaf")));
        }
        chip.append(h("button", {
          type: "button", class: "x", "aria-label": "Remove " + name,
          onclick: () => {
            CC.store.update(() => { items().splice(n, 1); });
            renderChips();
            input.focus();
          },
        }, icon("x")));
        if (shown.has(key)) chip.style.animation = "none";
        box.insertBefore(chip, input);
      });
      shown = now;
      if (opts.onChange) opts.onChange();
    }

    function add(text) {
      const raw = String(text || "").trim().replace(/,+$/, "");
      if (!raw) return;
      if (raw.length > 60) { setNote("That is a long name. Try a single ingredient.", true); return; }
      const clean = R().cleanText(raw);
      if (opts.kind === "exclude" && R().FAMILY_WORDS[clean]) {
        if (items().some((x) => x.family === clean)) { setNote("Already excluding " + clean + ".", true); return; }
        CC.store.update(() => { items().push({ text: raw, canonical: clean, family: true }); });
        setNote("Blocking every recipe that contains " + clean + ".");
        renderChips();
        return;
      }
      const res = db.index.normalizer.normalize(raw);
      const canonical = res.canonical;
      if (canonical && items().some((x) => x.canonical === canonical)) {
        setNote(CC.util.cap(canonical) + " is already on your list.", true);
        return;
      }
      CC.store.update(() => { items().push({ text: raw, canonical, kind: res.kind, expiring: false }); });
      if (res.kind === "fuzzy") setNote("Corrected “" + raw + "” to " + canonical + ".");
      else if (res.kind === "synonym" || res.kind === "descriptor") {
        if (clean !== canonical) setNote("Added “" + raw + "” as " + canonical + ".");
        else setNote("");
      } else if (!canonical) setNote("We don't have “" + raw + "” in any recipe yet. It stays on your list but won't change the results.", true);
      else setNote("");
      renderChips();
    }

    function close() {
      listbox.hidden = true; input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant"); active = -1;
    }
    function highlight(label, typed) {
      const i = label.toLowerCase().indexOf(typed.toLowerCase());
      if (i < 0 || !typed) return [label];
      return [label.slice(0, i), h("mark", {}, label.slice(i, i + typed.length)), label.slice(i + typed.length)];
    }
    function openFor(text) {
      options = CC.db.suggest(db, text, 6);
      listbox.textContent = "";
      if (!options.length) { close(); return; }
      options.forEach((e, n) => {
        listbox.append(h("li", {
          id: listId + "-" + n, role: "option", "aria-selected": "false",
          onmousedown: (ev) => { ev.preventDefault(); add(e.canonical); input.value = ""; close(); },
        }, h("span", {}, highlight(e.label, text.trim())), e.alias ? h("span", { class: "alias" }, "→ " + e.canonical) : null));
      });
      listbox.hidden = false; input.setAttribute("aria-expanded", "true"); active = -1;
    }
    function move(delta) {
      if (listbox.hidden || !options.length) return;
      active = (active + delta + options.length) % options.length;
      Array.from(listbox.children).forEach((li, n) => li.setAttribute("aria-selected", n === active ? "true" : "false"));
      input.setAttribute("aria-activedescendant", listId + "-" + active);
      listbox.children[active].scrollIntoView({ block: "nearest" });
    }

    input.addEventListener("input", () => {
      const v = input.value;
      if (v.includes(",")) { v.split(",").slice(0, -1).forEach(add); input.value = v.split(",").pop(); }
      openFor(input.value);
    });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") { ev.preventDefault(); if (listbox.hidden) openFor(input.value); move(1); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); move(-1); }
      else if (ev.key === "Escape") { if (!listbox.hidden) { ev.preventDefault(); close(); } }
      else if (ev.key === "Enter") {
        ev.preventDefault();
        if (!listbox.hidden && active >= 0) add(options[active].canonical); else add(input.value);
        input.value = ""; close();
      } else if (ev.key === "Backspace" && !input.value && items().length) {
        const last = items()[items().length - 1];
        CC.store.update(() => { items().pop(); });
        setNote("Removed " + (last.canonical || last.text) + ".");
        renderChips();
      }
    });
    input.addEventListener("blur", () => window.setTimeout(close, 120));

    if (opts.lead) box.append(opts.lead);
    box.append(input);
    if (opts.trail) box.append(opts.trail);
    const wrap = h("div", { class: "field" },
      h("label", { class: "field", for: id }, opts.label),
      h("div", { class: "combo" }, box, listbox, opts.overlay || null),
      h("p", { id: hintId, class: "hint" }, opts.hint),
      note);
    renderChips();
    return { el: wrap, add, renderChips, input, setNote };
  }

  function radioPills(name, legend, values, current, onPick, labels) {
    return h("fieldset", {},
      h("legend", {}, legend),
      h("div", { class: "pills" }, values.map((v) => h("label", { class: "pill" },
        h("input", { type: "radio", name, value: v, checked: v === current, onchange: () => onPick(v) }),
        h("span", {}, (labels && labels[v]) || v || "Any")))));
  }

  function render(root, db) {
    const st = CC.store.get();
    const f = st.filters;
    let errorNote = null;
    // The + button in the bar adds photos from the camera or gallery. The site's server reads
    // them, so visitors don't need any key; on the double-click copy it explains that.
    const pantryRef = {};
    const photo = CC.photos.control(db, pantryRef);
    const pantry = chipInput(db, {
      kind: "pantry", label: "Ingredients you have",
      placeholder: "Type an ingredient",
      hint: "Typos are fixed for you: “tomatoe” becomes tomato. Salt, oil, sugar, water and everyday masalas are assumed.",
      onChange: () => { if (errorNote) errorNote.textContent = ""; },
      lead: photo.slot, trail: photo.button, overlay: photo.menu,
    });
    Object.assign(pantryRef, pantry);
    const photoRow = h("div", { class: "photo-row" },
      photo.ready
        ? h("p", { class: "hint" }, "Tap ", h("b", {}, "+"), " to add photos from your camera or gallery. We'll spot the ingredients for you. Photos aren't stored.")
        : h("p", { class: "photo-note" }, icon("camera"),
            h("span", {}, "Photo scan works on the website version of Culinary Compass. Here, type your ingredients.")),
      photo.inputs);

    const exclude = chipInput(db, {
      kind: "exclude", label: "Never use",
      placeholder: "Allergies or dislikes",
      hint: "Type nuts, dairy, gluten, eggs or seafood to block a whole group.",
    });

    const timeOut = h("output", { for: "time" }, f.maxTime >= 120 ? "Any time" : "Up to " + f.maxTime + " min");
    const time = h("input", {
      id: "time", type: "range", min: "10", max: "120", step: "5", value: String(f.maxTime),
      "aria-valuetext": f.maxTime >= 120 ? "Any time" : f.maxTime + " minutes",
      oninput: () => {
        const v = Number(time.value);
        CC.store.update((s) => { s.filters.maxTime = v; });
        timeOut.textContent = v >= 120 ? "Any time" : "Up to " + v + " min";
        time.setAttribute("aria-valuetext", v >= 120 ? "Any time" : v + " minutes");
      },
    });

    const leftover = h("input", {
      type: "checkbox", id: "leftover", checked: f.leftover,
      onchange: () => {
        CC.store.update((s) => { s.filters.leftover = leftover.checked; });
        pantry.renderChips();
        pantry.setNote(leftover.checked ? "Tap the leaf on any ingredient you want to use up first. It counts double." : "");
      },
    });

    const occasions = [""].concat(R().OCCASIONS);
    const methodLabels = { "": "Any", simple: "Simple", medium: "Medium", elaborate: "Elaborate" };

    errorNote = h("p", { class: "note-live warn", "aria-live": "assertive" });
    const submit = () => {
      if (CC.photos.busy()) {
        errorNote.textContent = "Finishing your photos first…";
        CC.photos.whenIdle().then(() => { if (document.contains(errorNote)) { errorNote.textContent = ""; submit(); } });
        return;
      }
      if (!CC.store.get().pantry.length) {
        errorNote.textContent = "Add at least one ingredient first, or tap + to scan a photo of your fridge.";
        pantry.input.focus();
        return;
      }
      CC.app.go("#/results", { spin: true });
    };

    const form = h("form", { class: "panel", novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } },
      pantry.el, photoRow,
      h("div", { style: "height:18px" }),
      radioPills("occasion", "Occasion", occasions, f.occasion, (v) => CC.store.update((s) => { s.filters.occasion = v; }), { "": "Any" }),
      radioPills("diet", "Diet", R().DIETS, f.diet, (v) => CC.store.update((s) => { s.filters.diet = v; })),
      h("fieldset", {}, h("legend", {}, h("label", { for: "time" }, "Cooking time")), h("div", { class: "slider-row" }, time, timeOut)),
      radioPills("method", "Method", ["", "simple", "medium", "elaborate"], f.method, (v) => CC.store.update((s) => { s.filters.method = v; }), methodLabels),
      exclude.el,
      h("div", { style: "height:10px" }),
      h("label", { class: "switch", for: "leftover" }, leftover, h("span", { class: "track", "aria-hidden": "true" }),
        h("span", {}, h("b", {}, "Leftover-first"), h("span", { class: "muted small" }, "  Use-soon items count double"))),
      h("div", { style: "height:14px" }),
      h("div", { class: "cta-row" },
        h("button", { type: "submit", class: "btn primary big" }, icon("compass"), "Find recipes"),
        h("button", { type: "button", class: "btn ghost", onclick: () => {
          CC.photos.clear();
          CC.store.update((s) => { s.pantry = []; s.exclude = []; });
          CC.app.render();
        } }, "Clear")),
      errorNote);

    const saved = st.cookbook.map((c) => c.id);
    const picks = CC.smart.suggestions(db, saved, { k: 3, diet: f.diet });
    const side = h("aside", { class: "side-card" },
      picks.length ? h("div", { class: "panel" },
        h("p", { class: "eyebrow" }, "Picked for you"),
        h("h3", {}, "From your cookbook"),
        h("div", { class: "suggest-row" }, picks.map((p) => h("div", { class: "mini-card" },
          h("div", {}, h("div", { class: "t" }, p.name), h("div", { class: "why" }, "Similar to " + p.because)),
          h("a", { class: "btn small", href: "#/recipe/" + p.id }, "Open"))))) :
        h("div", { class: "panel" },
          h("div", { class: "ill-wrap" }, ill("chef-hat")),
          h("p", { class: "small muted", style: "text-align:center" }, "Save the recipes you love and you'll see similar dishes here.")));

    root.append(
      h("section", { class: "hero" },
        h("h1", { id: "page-title", tabindex: "-1" }, "What's in your fridge tonight?"),
        divider(),
        h("p", {}, "Add what you have. We'll find five dishes you can cook and tell you what's missing.")),
      h("div", { class: "find-grid" }, form, side));
  }

  CC.views = CC.views || {};
  CC.views.find = { render, chipInput };
})();
