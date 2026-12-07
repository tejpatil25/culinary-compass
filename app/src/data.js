/* Loads the recipes.json embedded in index.html and exposes lookup helpers. */
(function () {
  "use strict";
  const CC = window.CC;

  const AISLES = {
    vegetable: "Fruit and veg", fruit: "Fruit and veg", herb: "Fruit and veg",
    dairy: "Dairy and eggs", dairy_alt: "Dairy and eggs", egg: "Dairy and eggs",
    meat: "Meat and fish", seafood: "Meat and fish",
    grain: "Grains, breads and pulses", legume: "Grains, breads and pulses",
    spice: "Spices and masalas", nut_seed: "Nuts and seeds",
    sauce: "Sauces and pantry", sweetener: "Sauces and pantry", oil: "Sauces and pantry",
    other: "Sauces and pantry", beverage_base: "Sauces and pantry",
  };
  const AISLE_ORDER = ["Fruit and veg", "Dairy and eggs", "Meat and fish", "Grains, breads and pulses",
    "Nuts and seeds", "Spices and masalas", "Sauces and pantry"];

  function load() {
    const node = document.getElementById("cc-data");
    const data = JSON.parse(node.textContent);
    const index = new window.CCRecommender.RecipeIndex(data);
    const subs = new Map();
    for (const s of data.substitutions) {
      if (!subs.has(s.ingredient)) subs.set(s.ingredient, []);
      subs.get(s.ingredient).push(s);
    }
    // Autocomplete entries: canonical names and aliases of ingredients that appear in recipes.
    const usage = new Map();
    for (const r of data.recipes) for (const t of r.core) usage.set(t, (usage.get(t) || 0) + 1);
    const entries = [];
    for (const ing of data.ingredients) {
      if (!ing.used || ing.staple) continue;
      const pop = usage.get(ing.name) || 0;
      entries.push({ label: ing.name, canonical: ing.name, pop, alias: false });
      for (const a of ing.aliases) entries.push({ label: a, canonical: ing.name, pop, alias: true });
    }
    return { data, index, subs, entries, AISLES, AISLE_ORDER };
  }

  function suggest(db, text, limit) {
    const t = window.CCRecommender.cleanText(text);
    if (!t) return [];
    const seen = new Set();
    const scored = [];
    for (const e of db.entries) {
      const l = e.label.toLowerCase();
      let rank;
      if (l.startsWith(t)) rank = 0;
      else if (l.split(" ").some((w) => w.startsWith(t))) rank = 1;
      else if (t.length >= 3 && l.includes(t)) rank = 2;
      else continue;
      scored.push([rank, e.alias ? 1 : 0, -e.pop, l.length, e]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
    const out = [];
    for (const s of scored) {
      const e = s[4];
      if (seen.has(e.canonical)) continue;
      seen.add(e.canonical);
      out.push(e);
      if (out.length >= (limit || 6)) break;
    }
    return out;
  }

  const recipeById = (db, id) => {
    const i = db.index.byId.get(id);
    return i === undefined ? null : db.index.recipes[i];
  };
  const ingredient = (db, name) => db.index.ingredients.get(name);
  const aisleOf = (db, name) => {
    const ing = ingredient(db, name);
    return (ing && AISLES[ing.category]) || "Sauces and pantry";
  };

  CC.db = { load, suggest, recipeById, ingredient, aisleOf };
})();
