// The same ten cases as python/tests/test_recommender.py, run with: node --test app/tests/recommender.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const R = require("../src/recommender.js");

const root = path.resolve(__dirname, "..", "..");
const data = JSON.parse(fs.readFileSync(path.join(root, "data", "recipes.json"), "utf8"));
const PANTRIES = JSON.parse(fs.readFileSync(path.join(root, "python", "evaluation", "pantries.json"), "utf8"));
const idx = new R.RecipeIndex(data);
const spec = (id) => {
  const p = PANTRIES.find((x) => x.id === id);
  const s = Object.assign({}, p); delete s.id; delete s.name; return s;
};
const recipe = (id) => idx.recipes[idx.byId.get(id)];

// Independent diet check from ingredient flags, mirroring recommender.diet_ok.
function dietOk(rec, diet) {
  if (!diet || diet === "Non-vegetarian") return true;
  const canon = rec.ingredients.flatMap((i) => i.canonical);
  const animals = new Set(canon.map((c) => idx.ingredients.get(c).animal));
  const jainBad = canon.some((c) => idx.ingredients.get(c).jain_avoid);
  const subset = (allowed) => [...animals].every((a) => allowed.includes(a));
  if (diet === "Vegan") return subset(["none"]);
  if (diet === "Vegetarian") return subset(["none", "dairy", "honey"]);
  if (diet === "Eggetarian") return subset(["none", "dairy", "honey", "egg"]);
  if (diet === "Jain") return subset(["none", "dairy"]) && !jainBad;
  return false;
}

test("normalizer fixes typos and merges synonyms", () => {
  const n = idx.normalizer;
  const typos = { tomatoe: "tomato", onoin: "onion", paner: "paneer", capsicm: "bell pepper", corriander: "coriander" };
  for (const [raw, want] of Object.entries(typos)) {
    const res = n.normalize(raw);
    assert.equal(res.canonical, want, raw);
    assert.equal(res.kind, "fuzzy", raw);
  }
  const syn = { capsicum: "bell pepper", curd: "yogurt", "cottage cheese": "paneer", "Bell Peppers": "bell pepper", "red capsicum": "bell pepper" };
  for (const [raw, want] of Object.entries(syn)) assert.equal(n.normalize(raw).canonical, want, raw);
  for (const x of ["sumac", "dragon fruit", "kombucha"]) assert.equal(n.normalize(x).canonical, null, x);
});

test("tf-idf uses smooth idf and unit-length rows", () => {
  const N = idx.recipes.length;
  const term = "paneer";
  const df = idx.recipes.filter((r) => r.core.includes(term)).length;
  assert.ok(Math.abs(idx.idf[idx.col.get(term)] - (Math.log((1 + N) / (1 + df)) + 1)) < 1e-12);
  for (let i = 0; i < idx.rows.length; i++) {
    const norm = Math.sqrt(idx.rows[i].reduce((s, [, w]) => s + w * w, 0));
    if (idx.rows[i].length) assert.ok(Math.abs(norm - 1) < 1e-12);
  }
});

test("diet is a hard filter", () => {
  let violations = 0;
  for (const p of PANTRIES) {
    for (const diet of R.DIETS) {
      const out = R.recommend(idx, Object.assign(spec(p.id), { diet }));
      for (const r of out.results) if (!dietOk(recipe(r.id), diet)) violations++;
    }
  }
  assert.equal(violations, 0);
});

test("time and method are hard filters", () => {
  for (const p of PANTRIES) {
    const s = spec(p.id);
    const out = R.recommend(idx, s);
    if (out.status !== "ok") continue;
    for (const r of out.results) {
      assert.ok(recipe(r.id).time_min <= s.max_time);
      if (s.method) assert.equal(recipe(r.id).method, s.method);
    }
  }
});

test("exclusions block whole allergen groups", () => {
  const out = R.recommend(idx, spec("festive"));
  for (const r of out.results) {
    const cats = recipe(r.id).ingredients.flatMap((i) => i.canonical).flatMap((c) => idx.ingredients.get(c).allergens);
    assert.ok(!cats.includes("nuts"));
  }
  const blocked = idx.exclusionSet(["peanuts"]);
  assert.ok(blocked.has("peanuts") && blocked.has("peanut butter"));
  const out2 = R.recommend(idx, { pantry: ["banana", "milk"], exclude: ["peanuts"], k: 10 });
  for (const r of out2.results) assert.ok(!idx.allSets[idx.byId.get(r.id)].has("peanut butter"));
});

test("A quick vegetarian dinner pantry gets relevant dishes with explained scores", () => {
  const out = R.recommend(idx, spec("veg_dinner"));
  assert.equal(out.status, "ok");
  assert.equal(out.results.length, 5);
  const corrected = new Set(out.corrections.map((c) => c.canonical));
  assert.ok(corrected.has("paneer") && corrected.has("bell pepper"));
  for (const r of out.results) {
    assert.ok(r.matched.length >= 2);
    assert.ok(Math.abs(r.parts.sim + r.parts.cov + r.parts.occ - r.score) < 1e-9);
    assert.ok(r.score >= 0 && r.score <= 1);
  }
  assert.ok(out.results.some((r) => r.name.includes("Paneer")));
});

const ils = (results) => {
  const ids = results.map((r) => idx.byId.get(r.id));
  let s = 0, n = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { s += idx.itemSim(ids[i], ids[j]); n++; }
  return n ? s / n : 0;
};

test("MMR reduces near-duplicates", () => {
  let better = 0;
  for (const id of ["veg_dinner", "party", "leftover", "typos", "vegan"]) {
    const a = ils(R.recommend(idx, spec(id)).results);
    const b = ils(R.recommend(idx, Object.assign(spec(id), { use_mmr: false })).results);
    assert.ok(a <= b + 1e-12, id);
    if (a < b - 1e-9) better++;
  }
  assert.ok(better >= 1);
});

test("no match returns closest five with a suggestion", () => {
  const out = R.recommend(idx, spec("nomatch"));
  assert.equal(out.status, "no_match");
  assert.equal(out.results.length, 5);
  assert.deepEqual(new Set(out.unknown), new Set(["dragon fruit", "kombucha", "seaweed"]));
  assert.ok(out.suggestion.includes("Add a common one"));
  for (const r of out.results) assert.ok(dietOk(recipe(r.id), "Vegetarian"));
});

test("relax one filter when time is too tight", () => {
  const out = R.recommend(idx, { pantry: ["khoa", "sabudana"], diet: "Vegetarian", max_time: 20 });
  assert.equal(out.status, "relaxed");
  assert.equal(out.relaxed.filter, "time");
  assert.ok(out.relaxed.to > 20);
  assert.ok(out.suggestion.includes("Allow up to"));
  for (const r of out.results) {
    assert.ok(recipe(r.id).time_min <= out.relaxed.to);
    assert.ok(recipe(r.id).diets.includes("Vegetarian"));
  }
});

test("leftover-first boosts expiring ingredients", () => {
  const base = { pantry: ["cooked rice", "egg", "spinach", "tomato", "onion"], diet: "Eggetarian", k: 5 };
  const uses = (res) => res.results.filter((r) => r.matched.includes("cooked rice")).length;
  const plain = R.recommend(idx, base);
  const boosted = R.recommend(idx, Object.assign({}, base, { expiring: ["cooked rice"], leftover: true }));
  assert.ok(uses(boosted) > uses(plain));
  assert.ok(uses(boosted) >= 3);
});
