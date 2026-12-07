/* Recipe detail: quantities with serving scaler, steps, nutrition estimate, swaps, kitchen helper. */
(function () {
  "use strict";
  const CC = window.CC;
  const { h, icon, ill, divider, fmtQty, fmtTime, cap, listText } = CC.util;
  const PEOPLE = [1, 2, 4];

  function nearestPeople(servings) {
    let best = PEOPLE[0];
    for (const p of PEOPLE) if (Math.abs(p - servings) < Math.abs(best - servings)) best = p;
    return best;
  }

  function render(root, db, params) {
    const recipe = CC.db.recipeById(db, params.id);
    if (!recipe) {
      root.append(h("section", { class: "empty panel" }, ill("rolling-pin"),
        h("h1", { id: "page-title", tabindex: "-1" }, "We couldn't find that recipe"),
        h("p", {}, "The link may be old, or the recipe was removed from this version."),
        h("a", { class: "btn primary", href: "#/find" }, "Back to search")));
      return;
    }
    const st = CC.store.get();
    const pantrySet = new Set(st.pantry.map((p) => p.canonical).filter(Boolean));
    const missing = recipe.core.filter((t) => !pantrySet.has(t));
    let people = nearestPeople(recipe.servings);

    // ---- ingredients with scaler ----
    const ingList = h("ul", { class: "ing-list" });
    const drawIngredients = () => {
      ingList.textContent = "";
      const factor = people / recipe.servings;
      for (const ing of recipe.ingredients) {
        const have = ing.canonical.length && ing.canonical.every((c) => pantrySet.has(c));
        const state = ing.staple ? "basic" : have ? "ok" : "no";
        const label = state === "basic" ? "Pantry basic" : state === "ok" ? "You have this" : "Missing";
        let qtyText = fmtQty(ing, factor), note = ing.note || "";
        if (!qtyText) {
          qtyText = /^to taste/.test(note) ? "to taste" : "as needed";
          note = note.replace(/^to taste,?\s*/, "");
        }
        ingList.append(h("li", {},
          h("span", { class: "mark " + state, title: label }, icon(state === "ok" ? "check" : state === "no" ? "cart" : "pot")),
          h("span", { class: "sr-only" }, label + ": "),
          h("span", { class: "qty" }, qtyText),
          h("span", { class: "what" }, ing.item, note ? h("small", {}, note) : null)));
      }
    };
    drawIngredients();
    const scaler = h("fieldset", {}, h("legend", {}, "Cooking for"),
      h("div", { class: "seg" }, PEOPLE.map((p) => h("label", {},
        h("input", { type: "radio", name: "people", value: String(p), checked: p === people,
          onchange: () => { people = p; drawIngredients(); CC.util.announce("Quantities updated for " + p + (p === 1 ? " person" : " people")); } }),
        h("span", {}, p + (p === 1 ? " person" : " people"))))));

    // ---- steps ----
    const steps = h("ol", { class: "steps" }, recipe.steps.map((s) => h("li", {},
      h("span", {}, s.text, s.timer_sec ? h("span", { class: "timer-tag" }, icon("clock"), CC.util.fmtClock(s.timer_sec)) : null))));

    // ---- nutrition ----
    const n = recipe.nutrition;
    const nutri = h("section", { class: "panel", "aria-labelledby": "nutri-h" },
      h("h2", { id: "nutri-h" }, "Nutrition per serving", h("span", { class: "estimate" }, "estimate")),
      h("div", { class: "nutri" },
        h("div", {}, h("b", {}, String(n.kcal)), h("span", {}, "kcal")),
        h("div", {}, h("b", {}, n.protein_g + "g"), h("span", {}, "protein")),
        h("div", {}, h("b", {}, n.carbs_g + "g"), h("span", {}, "carbs")),
        h("div", {}, h("b", {}, n.fat_g + "g"), h("span", {}, "fat"))),
      h("p", { class: "hint" }, "Worked out from a small labelled table of " + db.data.ingredients.length + " ingredients (values per 100 g). Brands and portion sizes change the real numbers."));

    // ---- offline swaps ----
    const swapTargets = recipe.core.filter((t) => db.subs.has(t));
    const swapItem = (t) => h("li", {}, h("b", {}, t), pantrySet.has(t) ? h("span", { class: "muted small" }, "  (you have it)") : null,
      h("ul", { class: "small", style: "margin:4px 0 0;padding-left:18px" }, db.subs.get(t).map((s) => h("li", {},
        s.substitute === t ? "" : h("span", { class: pantrySet.has(s.substitute) ? "have-it" : "" }, s.substitute + (pantrySet.has(s.substitute) ? " (you have it)" : "") + ": "),
        s.note))));
    const missingSwaps = swapTargets.filter((t) => !pantrySet.has(t));
    const otherSwaps = swapTargets.filter((t) => pantrySet.has(t));
    const swaps = h("section", { class: "panel", "aria-labelledby": "swap-h" },
      h("h2", { id: "swap-h" }, "Swaps"),
      h("p", { class: "hint", style: "margin-top:0" }, "From our offline swap table. Works without internet or a key."),
      missingSwaps.length ? h("ul", { class: "subs" }, missingSwaps.map(swapItem)) : h("p", {}, missing.length ? "No swaps listed for what you're missing: " + listText(missing) + "." : "You have every core ingredient."),
      otherSwaps.length ? h("details", { style: "margin-top:10px" }, h("summary", { style: "cursor:pointer;min-height:44px;display:flex;align-items:center" }, "Swaps for ingredients you already have (" + otherSwaps.length + ")"),
        h("ul", { class: "subs" }, otherSwaps.map(swapItem))) : null);

    // ---- kitchen helper (Gemini, through this site's server) ----
    const aiOut = h("div", { "aria-live": "polite" });
    const runAI = async (btn, fn) => {
      aiOut.textContent = "";
      btn.disabled = true;
      aiOut.append(h("p", { class: "muted" }, "Thinking…"));
      try {
        const text = await fn();
        aiOut.textContent = "";
        aiOut.append(h("div", { class: "ai-out" }, text), h("p", { class: "ai-label" }, "Suggested by Google Gemini. Check it before you cook."));
      } catch (e) {
        aiOut.textContent = "";
        aiOut.append(h("p", { class: "photo-note" }, icon(e && e.kind === "offline" ? "wifiOff" : "info"),
          h("span", {}, ((e && e.message) || "That didn't work. Try again.") + " The swaps above always work.")));
      } finally { btn.disabled = false; }
    };
    const b1 = h("button", { type: "button", class: "btn small", onclick: () => runAI(b1, () => CC.ai.swaps(recipe, missing, st.filters.diet)) }, icon("spark"), "Suggest swaps for what I'm missing");
    const b2 = h("button", { type: "button", class: "btn small", onclick: () => runAI(b2, () => CC.ai.simplify(recipe)) }, icon("spark"), "Simplify the steps");
    const gem = h("section", { class: "panel", "aria-labelledby": "gem-h" },
      h("h2", { id: "gem-h" }, "Kitchen helper"),
      h("p", { class: "hint", style: "margin-top:0" }, CC.ai.available()
        ? "Quick ideas from Google Gemini. Needs an internet connection."
        : "Works on the website version of Culinary Compass."),
      h("div", { class: "row" }, b1, b2), aiOut);

    // ---- header actions ----
    const saved = CC.store.isSaved(recipe.id);
    const saveBtn = h("button", { type: "button", class: "btn", "aria-pressed": saved ? "true" : "false",
      onclick: () => {
        const on = CC.store.toggleSaved(recipe.id);
        saveBtn.setAttribute("aria-pressed", on ? "true" : "false");
        saveBtn.replaceChildren(icon(on ? "bookmarkFill" : "bookmark"), on ? "Saved" : "Save to cookbook");
        CC.util.toast(on ? "Saved. Add a note in your cookbook." : "Removed from your cookbook");
      } }, icon(saved ? "bookmarkFill" : "bookmark"), saved ? "Saved" : "Save to cookbook");

    const back = CC.app.lastOut ? h("a", { href: "#/results" }, "Back to results") : h("a", { href: "#/find" }, "Back to search");
    root.append(
      h("p", { class: "crumbs small" }, icon("left"), back),
      h("section", { class: "recipe-head" },
        h("p", { class: "eyebrow" }, recipe.cuisine + " · " + recipe.course),
        h("h1", { id: "page-title", tabindex: "-1", style: "margin:0" }, recipe.name),
        h("div", { class: "meta" },
          h("span", {}, icon("clock"), fmtTime(recipe.time_min)),
          h("span", {}, "Difficulty: " + recipe.difficulty), h("span", {}, "Method: " + cap(recipe.method)),
          h("span", {}, "Serves " + recipe.servings),
          h("span", { class: "tag diet-" + recipe.diet }, recipe.diet),
          recipe.diets.includes("Jain") ? h("span", { class: "tag diet-Jain" }, "Jain friendly") : null),
        recipe.occasions.length ? h("p", { class: "small muted", style: "margin:0" }, "Good for: " + recipe.occasions.join(", ")) : null,
        h("div", { class: "row" },
          h("button", { type: "button", class: "btn primary", onclick: () => CC.views.cook.open(db, recipe) }, icon("play"), "Start cook mode"),
          saveBtn,
          h("button", { type: "button", class: "btn", onclick: () => {
            const added = CC.store.addMissing(db, recipe, missing);
            CC.util.toast(missing.length ? (added ? "Added " + added + " to your shopping list" : "Already on your list") : "You have every core ingredient");
          } }, icon("cart"), missing.length ? "Add " + missing.length + " missing to list" : "Nothing to buy"))),
      divider(),
      h("div", { class: "recipe-grid" },
        h("div", {},
          h("section", { class: "panel", "aria-labelledby": "ing-h" }, h("h2", { id: "ing-h" }, "Ingredients"), scaler, ingList),
          nutri),
        h("div", {},
          h("section", { class: "panel", "aria-labelledby": "steps-h" }, h("h2", { id: "steps-h" }, "Steps"), steps),
          swaps, gem)));
  }

  CC.views = CC.views || {};
  CC.views.recipe = { render };
})();
