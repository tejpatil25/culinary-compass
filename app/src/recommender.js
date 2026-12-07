/* Culinary Compass recommender: a faithful port of python/recommender.py.
 * Same normaliser, same TF-IDF (smooth idf, L2 rows), same scoring, same MMR and the
 * same tie-breaking, so python/tests/test_parity.py can demand identical top-5 lists.
 * Works in the browser (window.CCRecommender) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CCRecommender = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DIETS = ["Vegetarian", "Vegan", "Non-vegetarian", "Eggetarian", "Jain"];
  const OCCASIONS = ["Quick weekday", "Breakfast", "Smoothies and drinks", "Party",
    "Festive", "Healthy", "Evening snacks"];
  const METHODS = ["simple", "medium", "elaborate"];
  const DEFAULT_WEIGHTS = { sim: 0.55, cov: 0.30, occ: 0.15 };
  const EXPIRING_WEIGHT = 2.0;
  const CANDIDATE_POOL = 25;
  const MMR_LAMBDA = 0.75;

  const DESCRIPTORS = new Set(("large small medium big fresh finely roughly chopped sliced diced " +
    "grated boiled ripe frozen thick thin whole raw red green yellow kashmiri dried dry roasted " +
    "toasted crushed minced hot cold chilled warm boiling blended sour firm soft plain organic " +
    "black brown white fried peeled mashed light extra salted unsalted melted homemade readymade " +
    "tender juicy spiced steamed baby cooked sweet smoked lean a some few").split(" "));
  const TRAILING = new Set(("slices slice cubes cube pieces piece chunks florets leaves sprigs " +
    "stalks stalk wedges rings fillets fillet strips powder paste puree juice").split(" "));
  const FAMILY_WORDS = {
    "dairy": "dairy", "milk products": "dairy", "lactose": "dairy",
    "nuts": "nuts", "nut": "nuts", "tree nuts": "nuts",
    "gluten": "gluten", "wheat": "gluten",
    "peanut": "peanut", "peanuts": "peanut",
    "soy": "soy", "soya": "soy",
    "sesame": "sesame",
    "seafood": "seafood", "fish": "seafood", "shellfish": "shellfish",
    "egg": "egg", "eggs": "egg",
    "meat": "meat",
  };

  /** Half-up rounding to 10 decimals, identical to recommender.q in Python. */
  function q(x) { return Math.floor(x * 1e10 + 0.5) / 1e10; }

  function cleanText(text) {
    let t = String(text).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
    t = t.replace(/&/g, " and ").replace(/[^a-z\- ]+/g, " ");
    return t.replace(/\s+/g, " ").trim();
  }

  /** Optimal string alignment distance (Levenshtein plus adjacent swaps). */
  function editDistance(a, b) {
    const n = a.length, m = b.length;
    if (a === b) return 0;
    if (n === 0 || m === 0) return Math.max(n, m);
    const d = [];
    for (let i = 0; i <= n; i++) { d.push(new Array(m + 1).fill(0)); d[i][0] = i; }
    for (let j = 0; j <= m; j++) d[0][j] = j;
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[n][m];
  }

  function maxTypoDistance(n) { return n <= 3 ? 0 : n <= 8 ? 1 : 2; }

  function cmpTuple(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  }

  class Normalizer {
    constructor(ingredients) {
      this.alias = new Map();
      for (const ing of ingredients) {
        for (const a of [ing.name].concat(ing.aliases || [])) this.alias.set(cleanText(a), ing.name);
      }
      this.keys = Array.from(this.alias.keys()).sort();
    }
    _lookup(t) {
      if (this.alias.has(t)) return this.alias.get(t);
      const variants = [];
      if (t.endsWith("ies")) variants.push(t.slice(0, -3) + "y");
      if (t.endsWith("oes")) variants.push(t.slice(0, -2));
      if (t.endsWith("es")) variants.push(t.slice(0, -2));
      if (t.endsWith("s")) variants.push(t.slice(0, -1));
      for (const v of variants) if (this.alias.has(v)) return this.alias.get(v);
      return null;
    }
    _candidates(t) {
      const out = [t];
      let words = t.split(" ");
      while (words.length > 1 && DESCRIPTORS.has(words[0])) {
        words = words.slice(1);
        out.push(words.join(" "));
      }
      let tail = words.slice();
      while (tail.length > 1 && TRAILING.has(tail[tail.length - 1])) {
        tail = tail.slice(0, -1);
        out.push(tail.join(" "));
      }
      return out;
    }
    _fuzzy(t) {
      const limit = maxTypoDistance(t.length);
      let best = null;
      for (const k of this.keys) {
        if (Math.abs(k.length - t.length) > limit) continue;
        const d = editDistance(t, k);
        if (d > limit) continue;
        const rank = [d, k[0] === t[0] ? 0 : 1, Math.abs(k.length - t.length), k];
        if (best === null || cmpTuple(rank, best) < 0) best = rank;
      }
      return best === null ? null : best[3];
    }
    normalize(text, allowFuzzy = true) {
      const t = cleanText(text);
      if (!t) return { input: text, canonical: null, kind: "empty" };
      const cands = this._candidates(t);
      for (let i = 0; i < cands.length; i++) {
        const hit = this._lookup(cands[i]);
        if (hit) {
          const kind = (i === 0 && cands[i] === hit) ? "exact" : (i === 0 ? "synonym" : "descriptor");
          return { input: text, canonical: hit, kind };
        }
      }
      if (allowFuzzy) {
        for (const c of [cands[0], cands[cands.length - 1]]) {
          const k = this._fuzzy(c);
          if (k) return { input: text, canonical: this.alias.get(k), kind: "fuzzy", matched: k };
        }
      }
      return { input: text, canonical: null, kind: "unknown" };
    }
  }

  class RecipeIndex {
    constructor(data) {
      this.data = data;
      this.recipes = data.recipes;
      this.byId = new Map(this.recipes.map((r, i) => [r.id, i]));
      this.ingredients = new Map(data.ingredients.map((g) => [g.name, g]));
      this.normalizer = new Normalizer(data.ingredients);
      const vocab = new Set();
      for (const r of this.recipes) for (const t of r.core) vocab.add(t);
      this.vocab = Array.from(vocab).sort();
      this.col = new Map(this.vocab.map((t, j) => [t, j]));
      const n = this.recipes.length;
      const df = new Array(this.vocab.length).fill(0);
      for (const r of this.recipes) for (const t of r.core) df[this.col.get(t)] += 1;
      this.idf = df.map((x) => Math.log((1 + n) / (1 + x)) + 1);
      // Sparse rows: arrays of [column, weight] sorted by column.
      this.rows = this.recipes.map((r) => {
        const cols = r.core.map((t) => this.col.get(t)).sort((a, b) => a - b);
        let ss = 0;
        for (const j of cols) ss += this.idf[j] * this.idf[j];
        const norm = Math.sqrt(ss);
        return cols.map((j) => [j, norm > 0 ? this.idf[j] / norm : 0]);
      });
      this.coreSets = this.recipes.map((r) => new Set(r.core));
      this.allSets = this.recipes.map((r) => {
        const s = new Set();
        for (const ing of r.ingredients) for (const c of ing.canonical) s.add(c);
        return s;
      });
    }

    normalizeList(items) {
      const seen = new Set(), out = [], corrections = [], unknown = [];
      for (const raw of items || []) {
        const res = this.normalizer.normalize(raw);
        const c = res.canonical;
        if (c === null) {
          if (res.kind !== "empty") unknown.push(raw);
          continue;
        }
        if (["fuzzy", "synonym", "descriptor"].includes(res.kind) && cleanText(raw) !== c) {
          corrections.push({ input: raw, canonical: c, kind: res.kind });
        }
        if (!seen.has(c)) { seen.add(c); out.push(c); }
      }
      return [out, corrections, unknown];
    }

    exclusionSet(items) {
      const blocked = new Set();
      for (const raw of items || []) {
        const t = cleanText(raw);
        const fam = FAMILY_WORDS[t];
        if (fam) {
          for (const [name, ing] of this.ingredients) {
            if (fam === "meat") { if (ing.animal === "meat") blocked.add(name); }
            else if (ing.allergens.includes(fam)) blocked.add(name);
          }
          continue;
        }
        const c = this.normalizer.normalize(raw).canonical;
        if (c) blocked.add(c);
      }
      return blocked;
    }

    pantryVector(pantry, expiring, leftover) {
      const v = new Array(this.vocab.length).fill(0);
      for (const t of pantry) {
        const j = this.col.get(t);
        if (j === undefined) continue;
        const w = (leftover && expiring.has(t)) ? EXPIRING_WEIGHT : 1.0;
        v[j] = w * this.idf[j];
      }
      let ss = 0;
      for (const x of v) ss += x * x;
      const norm = Math.sqrt(ss);
      return norm > 0 ? v.map((x) => x / norm) : v;
    }

    passes(i, diet, maxTime, method, blocked) {
      const r = this.recipes[i];
      if (diet && diet !== "Non-vegetarian" && !r.diets.includes(diet)) return false;
      if (maxTime !== null && maxTime !== undefined && r.time_min > maxTime) return false;
      if (method && r.method !== method) return false;
      if (blocked.size) { for (const c of this.allSets[i]) if (blocked.has(c)) return false; }
      return true;
    }

    rowDot(i, vec) {
      let s = 0;
      for (const [j, w] of this.rows[i]) s += w * vec[j];
      return s;
    }

    itemSim(a, b) {
      const ra = this.rows[a], rb = this.rows[b];
      let x = 0, y = 0, s = 0;
      while (x < ra.length && y < rb.length) {
        if (ra[x][0] === rb[y][0]) { s += ra[x][1] * rb[y][1]; x++; y++; }
        else if (ra[x][0] < rb[y][0]) x++;
        else y++;
      }
      return s;
    }
  }

  function activeWeights(weights, occasion) {
    const w = { sim: +(weights.sim || 0), cov: +(weights.cov || 0), occ: +(weights.occ || 0) };
    if (!occasion) w.occ = 0;
    const total = w.sim + w.cov + w.occ;
    for (const k of ["sim", "cov", "occ"]) w[k] = total > 0 ? w[k] / total : 0;
    return w;
  }

  function scoreAll(index, idxs, pvec, pset, occasion, w) {
    return idxs.map((i) => {
      const r = index.recipes[i];
      const core = index.coreSets[i];
      const sim = index.rowDot(i, pvec);
      let have = 0;
      for (const t of core) if (pset.has(t)) have++;
      const cov = core.size ? have / core.size : 1.0;
      const occ = (occasion && r.occasions.includes(occasion)) ? 1.0 : 0.0;
      const score = w.sim * sim + w.cov * cov + w.occ * occ;
      return { i, id: r.id, sim, cov, occ, score };
    });
  }

  function rank(rows) {
    return rows.slice().sort((a, b) => cmpTuple([-q(a.score), a.id], [-q(b.score), b.id]));
  }

  function mmr(index, ranked, k, lam, useMmr) {
    const pool = ranked.slice(0, CANDIDATE_POOL);
    if (!useMmr) return pool.slice(0, k);
    const chosen = [];
    const rest = pool.slice();
    while (rest.length && chosen.length < k) {
      let best = null, bestKey = null;
      for (const c of rest) {
        let red = 0;
        if (chosen.length) red = Math.max(...chosen.map((s) => index.itemSim(c.i, s.i)));
        const val = lam * c.score - (1 - lam) * red;
        const key = [-q(val), -q(c.score), c.id];
        if (bestKey === null || cmpTuple(key, bestKey) < 0) { best = c; bestKey = key; }
      }
      chosen.push(best);
      rest.splice(rest.indexOf(best), 1);
    }
    return chosen;
  }

  function decorate(index, rows, pset, w) {
    return rows.map((r) => {
      const rec = index.recipes[r.i];
      return {
        id: rec.id, name: rec.name,
        score: q(r.score), sim: q(r.sim), cov: q(r.cov), occ: r.occ,
        parts: { sim: q(w.sim * r.sim), cov: q(w.cov * r.cov), occ: q(w.occ * r.occ) },
        matched: rec.core.filter((t) => pset.has(t)),
        missing: rec.core.filter((t) => !pset.has(t)),
      };
    });
  }

  /** Top-k recipes for a pantry. Diet, time, method and exclusions are hard filters. */
  function recommend(index, opts) {
    const o = Object.assign({
      pantry: [], diet: null, occasion: null, max_time: null, method: null, exclude: [],
      expiring: [], leftover: false, k: 5, weights: null, use_mmr: true, mmr_lambda: MMR_LAMBDA,
    }, opts || {});
    const w = activeWeights(o.weights || DEFAULT_WEIGHTS, o.occasion);
    const [pList, corrections, unknown] = index.normalizeList(o.pantry);
    const [expList] = index.normalizeList(o.expiring);
    const pset = new Set(pList);
    const eset = new Set(expList.filter((t) => pset.has(t)));
    const blocked = index.exclusionSet(o.exclude);
    const pvec = index.pantryVector(pList, eset, o.leftover);

    const all = index.recipes.map((_, i) => i);
    const run = (mt, me) => {
      const idxs = all.filter((i) => index.passes(i, o.diet, mt, me, blocked));
      return scoreAll(index, idxs, pvec, pset, o.occasion, w).filter((r) => r.sim > 0);
    };
    const base = {
      pantry: pList, corrections, unknown, blocked: Array.from(blocked).sort(),
      weights: { sim: q(w.sim), cov: q(w.cov), occ: q(w.occ) },
    };

    let rows = run(o.max_time, o.method);
    if (rows.length) {
      const top = mmr(index, rank(rows), o.k, o.mmr_lambda, o.use_mmr);
      return Object.assign(base, { status: "ok", relaxed: null, suggestion: null,
        results: decorate(index, top, pset, w) });
    }

    // Nothing matched: relax time or method (never diet or exclusions).
    let options = [];
    if (o.max_time !== null && o.max_time !== undefined) options.push(["time", run(null, o.method)]);
    if (o.method) options.push(["method", run(o.max_time, null)]);
    options = options.filter((x) => x[1].length);
    if (options.length) {
      let pick = options[0];
      for (const x of options) if (x[1].length > pick[1].length) pick = x;
      const [name, relaxedRows] = pick;
      const top = mmr(index, rank(relaxedRows), o.k, o.mmr_lambda, o.use_mmr);
      const res = decorate(index, top, pset, w);
      let relaxed, msg;
      if (name === "time") {
        const need = Math.max(...top.map((r) => index.recipes[r.i].time_min));
        relaxed = { filter: "time", from: o.max_time, to: need };
        msg = `Nothing fits in ${o.max_time} min. Allow up to ${need} min to cook these.`;
      } else {
        relaxed = { filter: "method", from: o.method, to: null };
        msg = `No ${o.method} recipe uses these. Switch method to Any to see these.`;
      }
      return Object.assign(base, { status: "relaxed", relaxed, suggestion: msg, results: res });
    }

    let idxs = all.filter((i) => index.passes(i, o.diet, o.max_time, o.method, blocked));
    if (!idxs.length) idxs = all.filter((i) => index.passes(i, o.diet, null, null, blocked));
    rows = scoreAll(index, idxs, pvec, pset, o.occasion, w);
    rows.sort((a, b) => cmpTuple(
      [-a.occ, index.coreSets[a.i].size, index.recipes[a.i].time_min, a.id],
      [-b.occ, index.coreSets[b.i].size, index.recipes[b.i].time_min, b.id]));
    const msg = "None of your ingredients appear in our recipes yet. Add a common one such as " +
      "onion, tomato or paneer, or loosen the time limit.";
    return Object.assign(base, { status: "no_match", relaxed: null, suggestion: msg,
      results: decorate(index, rows.slice(0, o.k), pset, w) });
  }

  return { DIETS, OCCASIONS, METHODS, DEFAULT_WEIGHTS, EXPIRING_WEIGHT, FAMILY_WORDS,
    q, cleanText, editDistance, Normalizer, RecipeIndex, recommend, activeWeights };
});
