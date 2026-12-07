/* App state in localStorage: pantry, filters, cookbook, shopping list and settings. */
(function () {
  "use strict";
  const CC = window.CC;
  const { storage } = CC.util;
  const KEY = "culinary-compass.v1";

  const DEFAULTS = () => ({
    pantry: [],             // [{text, canonical, kind, expiring}]
    exclude: [],            // [{text, canonical, family}]
    filters: { diet: "Vegetarian", occasion: "", maxTime: 30, method: "", leftover: false },
    cookbook: [],           // [{id, note, savedAt}]
    list: [],               // [{key, canonical, label, amount, unit, qty, recipeId, recipeName, checked}]
    settings: { theme: "system", intro: true },
  });

  let state = DEFAULTS();
  const listeners = new Set();

  function load() {
    const saved = storage.get(KEY, null);
    if (saved && typeof saved === "object") {
      const d = DEFAULTS();
      state = {
        pantry: Array.isArray(saved.pantry) ? saved.pantry : d.pantry,
        exclude: Array.isArray(saved.exclude) ? saved.exclude : d.exclude,
        filters: Object.assign(d.filters, saved.filters || {}),
        cookbook: Array.isArray(saved.cookbook) ? saved.cookbook : d.cookbook,
        list: Array.isArray(saved.list) ? saved.list : d.list,
        settings: Object.assign(d.settings, saved.settings || {}),
      };
      // Older versions stored a personal Gemini key here; it is no longer used, so remove it.
      delete state.settings.geminiKey;
      delete state.settings.geminiModel;
    }
    return state;
  }
  function save() {
    storage.set(KEY, state);
    for (const fn of listeners) fn(state);
  }
  const get = () => state;
  const onChange = (fn) => listeners.add(fn);

  function update(mutator) { mutator(state); save(); }

  // ---- cookbook ----
  const isSaved = (id) => state.cookbook.some((c) => c.id === id);
  function toggleSaved(id) {
    update((s) => {
      if (s.cookbook.some((c) => c.id === id)) s.cookbook = s.cookbook.filter((c) => c.id !== id);
      else s.cookbook.unshift({ id, note: "", savedAt: new Date().toISOString() });
    });
    return isSaved(id);
  }
  function setNote(id, note) {
    update((s) => { const c = s.cookbook.find((x) => x.id === id); if (c) c.note = note.slice(0, 2000); });
  }
  function exportCookbook(db) {
    return {
      app: "Culinary Compass", format: 1, exported: new Date().toISOString(),
      recipes: state.cookbook.map((c) => {
        const r = CC.db.recipeById(db, c.id);
        return { id: c.id, name: r ? r.name : "", note: c.note, savedAt: c.savedAt };
      }),
    };
  }
  /** Merges an exported cookbook. Unknown recipe ids are skipped. Returns counts. */
  function importCookbook(db, obj) {
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.recipes)) throw new Error("This file is not a Culinary Compass cookbook.");
    let added = 0, updated = 0, skipped = 0;
    update((s) => {
      for (const item of obj.recipes) {
        if (!item || typeof item.id !== "string" || !CC.db.recipeById(db, item.id)) { skipped++; continue; }
        const note = typeof item.note === "string" ? item.note.slice(0, 2000) : "";
        const have = s.cookbook.find((c) => c.id === item.id);
        if (have) { if (note && note !== have.note) { have.note = note; updated++; } }
        else { s.cookbook.push({ id: item.id, note, savedAt: typeof item.savedAt === "string" ? item.savedAt : new Date().toISOString() }); added++; }
      }
    });
    return { added, updated, skipped };
  }

  // ---- shopping list ----
  /** Adds the missing core ingredients of a recipe. Returns how many were new. */
  function addMissing(db, recipe, missing) {
    let added = 0;
    update((s) => {
      for (const name of missing) {
        const line = recipe.ingredients.find((i) => i.canonical.includes(name));
        const key = name + "|" + recipe.id;
        if (s.list.some((x) => x.key === key)) continue;
        s.list.push({
          key, canonical: name, label: name,
          qty: line ? line.qty : null, unit: line ? line.unit : null,
          amount: line ? CC.util.fmtQty(line, 1) : "",
          recipeId: recipe.id, recipeName: recipe.name, checked: false,
        });
        added++;
      }
    });
    return added;
  }
  function toggleItem(canonical, checked) {
    update((s) => { for (const x of s.list) if (x.canonical === canonical) x.checked = checked; });
  }
  function removeItem(canonical) { update((s) => { s.list = s.list.filter((x) => x.canonical !== canonical); }); }
  function clearList(onlyChecked) { update((s) => { s.list = onlyChecked ? s.list.filter((x) => !x.checked) : []; }); }

  /** Groups list rows by ingredient, merging amounts that share a unit. */
  function groupedList(db) {
    const map = new Map();
    for (const x of state.list) {
      if (!map.has(x.canonical)) map.set(x.canonical, { canonical: x.canonical, rows: [], checked: true });
      const g = map.get(x.canonical);
      g.rows.push(x);
      g.checked = g.checked && x.checked;
    }
    const groups = [];
    for (const g of map.values()) {
      const byUnit = new Map();
      const loose = [];
      for (const r of g.rows) {
        if (r.qty === null || r.qty === undefined) { if (r.amount) loose.push(r.amount); continue; }
        const u = r.unit || "";
        byUnit.set(u, (byUnit.get(u) || 0) + r.qty);
      }
      const parts = [];
      for (const [u, q] of byUnit) parts.push(CC.util.fmtQty({ qty: q, unit: u || null }, 1));
      g.amount = parts.concat(loose).join(" + ");
      g.recipes = Array.from(new Set(g.rows.map((r) => r.recipeName)));
      g.aisle = CC.db.aisleOf(db, g.canonical);
      groups.push(g);
    }
    return groups;
  }

  function clearAll() {
    storage.remove(KEY);
    state = DEFAULTS();
    save();
  }

  CC.store = { load, save, get, update, onChange, isSaved, toggleSaved, setNote, exportCookbook,
    importCookbook, addMissing, toggleItem, removeItem, clearList, groupedList, clearAll, DEFAULTS };
})();
