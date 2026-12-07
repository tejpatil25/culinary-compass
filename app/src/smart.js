/* Smart suggestions: an on-device, content-based recommender driven by the cookbook.
 * Profile = mean TF-IDF vector of saved recipes. Candidates are scored by cosine with the
 * profile plus a small bonus for cuisines the user saves often. It is kept separate from the
 * main ranking so the evaluated recommender (and its Python twin) stays reproducible. */
(function () {
  "use strict";
  const CC = window.CC;
  const CUISINE_BONUS = 0.15;

  function suggestions(db, savedIds, opts) {
    const o = Object.assign({ k: 4, diet: null }, opts || {});
    const idx = db.index;
    const saved = savedIds.map((id) => idx.byId.get(id)).filter((i) => i !== undefined);
    if (!saved.length) return [];
    const profile = new Array(idx.vocab.length).fill(0);
    for (const i of saved) for (const [j, w] of idx.rows[i]) profile[j] += w / saved.length;
    let norm = Math.sqrt(profile.reduce((s, x) => s + x * x, 0));
    if (norm === 0) norm = 1;
    const cuisineCount = new Map();
    for (const i of saved) {
      const c = idx.recipes[i].cuisine;
      cuisineCount.set(c, (cuisineCount.get(c) || 0) + 1);
    }
    const savedSet = new Set(saved);
    const out = [];
    for (let i = 0; i < idx.recipes.length; i++) {
      if (savedSet.has(i)) continue;
      const r = idx.recipes[i];
      if (o.diet && o.diet !== "Non-vegetarian" && !r.diets.includes(o.diet)) continue;
      const cos = idx.rowDot(i, profile) / norm;
      const share = (cuisineCount.get(r.cuisine) || 0) / saved.length;
      const score = cos + CUISINE_BONUS * share;
      if (score <= 0) continue;
      let because = saved[0], bestSim = -1;
      for (const s of saved) {
        const sim = idx.itemSim(i, s);
        if (sim > bestSim) { bestSim = sim; because = s; }
      }
      out.push({ id: r.id, name: r.name, score, because: idx.recipes[because].name, cuisine: r.cuisine });
    }
    out.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return out.slice(0, o.k);
  }

  CC.smart = { suggestions };
})();
