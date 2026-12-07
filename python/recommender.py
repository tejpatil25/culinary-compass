"""Culinary Compass recommender.

Core logic shared by the cleaning pipeline, the evaluation scripts and the tests.
The browser version in app/src/recommender.js is a line-by-line port of this file;
python/tests/test_parity.py checks that both return the same top 5 and scores.

Scoring, for a pantry P and a recipe r that passes the hard filters:

    sim(r)  = cosine( tfidf(r.core), tfidf(P) )        TF-IDF over cleaned ingredients
    cov(r)  = |r.core & P| / |r.core|                  share of the recipe you already have
    occ(r)  = 1 if the chosen occasion is one of r's occasions, else 0
    score   = w_sim*sim + w_cov*cov + w_occ*occ        weights renormalised over active terms

"core" ingredients are the recipe's ingredients minus pantry basics (salt, oil, water,
sugar and the everyday Indian spices), which we assume every kitchen has.
The top 25 by score are re-ranked with Maximal Marginal Relevance (MMR) so the
final five are not near-duplicates of each other.
"""
from __future__ import annotations

import json
import math
import re
import unicodedata
from pathlib import Path

import numpy as np

DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "recipes.json"

DIETS = ["Vegetarian", "Vegan", "Non-vegetarian", "Eggetarian", "Jain"]
OCCASIONS = ["Quick weekday", "Breakfast", "Smoothies and drinks", "Party",
             "Festive", "Healthy", "Evening snacks"]
METHODS = ["simple", "medium", "elaborate"]

DEFAULT_WEIGHTS = {"sim": 0.55, "cov": 0.30, "occ": 0.15}
EXPIRING_WEIGHT = 2.0      # pantry weight for items marked "use soon" in leftover-first mode
CANDIDATE_POOL = 25        # how many top-scored recipes MMR may choose from
MMR_LAMBDA = 0.75          # 1.0 = pure relevance, 0.0 = pure diversity

# Words that describe an ingredient but are not part of its name.
DESCRIPTORS = {
    "large", "small", "medium", "big", "fresh", "finely", "roughly", "chopped", "sliced",
    "diced", "grated", "boiled", "ripe", "frozen", "thick", "thin", "whole", "raw", "red",
    "green", "yellow", "kashmiri", "dried", "dry", "roasted", "toasted", "crushed", "minced",
    "hot", "cold", "chilled", "warm", "boiling", "blended", "sour", "firm", "soft", "plain",
    "organic", "black", "brown", "white", "fried", "peeled", "mashed", "light", "extra",
    "salted", "unsalted", "melted", "homemade", "readymade", "tender", "juicy", "spiced",
    "steamed", "baby", "cooked", "sweet", "smoked", "lean", "a", "some", "few",
}
# Words that describe the cut or form at the end of a name ("bread cubes", "basa fillets").
TRAILING = {
    "slices", "slice", "cubes", "cube", "pieces", "piece", "chunks", "florets", "leaves",
    "sprigs", "stalks", "stalk", "wedges", "rings", "fillets", "fillet", "strips", "powder",
    "paste", "puree", "juice",
}
# Words a user can type in the exclude box to block a whole allergen group.
FAMILY_WORDS = {
    "dairy": "dairy", "milk products": "dairy", "lactose": "dairy",
    "nuts": "nuts", "nut": "nuts", "tree nuts": "nuts",
    "gluten": "gluten", "wheat": "gluten",
    "peanut": "peanut", "peanuts": "peanut",
    "soy": "soy", "soya": "soy",
    "sesame": "sesame",
    "seafood": "seafood", "fish": "seafood", "shellfish": "shellfish",
    "egg": "egg", "eggs": "egg",
    "meat": "meat",
}


def q(x: float) -> float:
    """Round to 10 decimals the same way in Python and JS (half up), so ties sort identically."""
    return math.floor(x * 1e10 + 0.5) / 1e10


def clean_text(text: str) -> str:
    t = unicodedata.normalize("NFKD", str(text).lower())
    t = re.sub(r"[\u0300-\u036f]", "", t).replace("&", " and ")
    t = re.sub(r"[^a-z\- ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def edit_distance(a: str, b: str) -> int:
    """Optimal string alignment distance: Levenshtein plus adjacent swaps ("onoin" -> "onion" = 1)."""
    n, m = len(a), len(b)
    if a == b:
        return 0
    if n == 0 or m == 0:
        return max(n, m)
    d = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        d[i][0] = i
    for j in range(m + 1):
        d[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                d[i][j] = min(d[i][j], d[i - 2][j - 2] + 1)
    return d[n][m]


def max_typo_distance(n: int) -> int:
    """Short words tolerate one slip; long words two. Stricter limits caused wrong guesses."""
    if n <= 3:
        return 0
    if n <= 8:
        return 1
    return 2


class Normalizer:
    """Maps free text ("Tomatoe", "red capsicum", "cottage cheese") to a canonical ingredient."""

    def __init__(self, ingredients: list[dict]):
        self.alias = {}
        for ing in ingredients:
            for a in [ing["name"]] + list(ing.get("aliases", [])):
                self.alias[clean_text(a)] = ing["name"]
        self.keys = sorted(self.alias)

    def _lookup(self, t: str):
        if t in self.alias:
            return self.alias[t]
        variants = []
        if t.endswith("ies"):
            variants.append(t[:-3] + "y")
        if t.endswith("oes"):
            variants.append(t[:-2])
        if t.endswith("es"):
            variants.append(t[:-2])
        if t.endswith("s"):
            variants.append(t[:-1])
        for v in variants:
            if v in self.alias:
                return self.alias[v]
        return None

    def _candidates(self, t: str) -> list[str]:
        """The text itself, then versions with descriptor words removed from the front
        and form words removed from the end."""
        out = [t]
        words = t.split(" ")
        while len(words) > 1 and words[0] in DESCRIPTORS:
            words = words[1:]
            out.append(" ".join(words))
        tail = list(words)
        while len(tail) > 1 and tail[-1] in TRAILING:
            tail = tail[:-1]
            out.append(" ".join(tail))
        return out

    def _fuzzy(self, t: str):
        limit = max_typo_distance(len(t))
        best = None
        for k in self.keys:
            if abs(len(k) - len(t)) > limit:
                continue
            d = edit_distance(t, k)
            if d > limit:
                continue
            rank = (d, 0 if k[:1] == t[:1] else 1, abs(len(k) - len(t)), k)
            if best is None or rank < best:
                best = rank
        return None if best is None else best[3]

    def normalize(self, text: str, allow_fuzzy: bool = True) -> dict:
        t = clean_text(text)
        if not t:
            return {"input": text, "canonical": None, "kind": "empty"}
        cands = self._candidates(t)
        for i, c in enumerate(cands):
            hit = self._lookup(c)
            if hit:
                kind = "exact" if (i == 0 and c == hit) else ("synonym" if i == 0 else "descriptor")
                return {"input": text, "canonical": hit, "kind": kind}
        if allow_fuzzy:
            for c in (cands[0], cands[-1]):
                k = self._fuzzy(c)
                if k:
                    return {"input": text, "canonical": self.alias[k], "kind": "fuzzy", "matched": k}
        return {"input": text, "canonical": None, "kind": "unknown"}


def load_data(path: str | Path | None = None) -> dict:
    with open(path or DATA_PATH, encoding="utf-8") as fh:
        return json.load(fh)


class RecipeIndex:
    """TF-IDF index over the recipes' core ingredients (sklearn-equivalent: smooth idf, L2 rows)."""

    def __init__(self, data: dict):
        self.data = data
        self.recipes = data["recipes"]
        self.by_id = {r["id"]: i for i, r in enumerate(self.recipes)}
        self.ingredients = {ing["name"]: ing for ing in data["ingredients"]}
        self.normalizer = Normalizer(data["ingredients"])
        self.vocab = sorted({t for r in self.recipes for t in r["core"]})
        self.col = {t: j for j, t in enumerate(self.vocab)}
        n = len(self.recipes)
        df = np.zeros(len(self.vocab))
        for r in self.recipes:
            for t in r["core"]:
                df[self.col[t]] += 1
        self.idf = np.log((1.0 + n) / (1.0 + df)) + 1.0
        X = np.zeros((n, len(self.vocab)))
        for i, r in enumerate(self.recipes):
            for t in r["core"]:
                X[i, self.col[t]] = self.idf[self.col[t]]
            norm = math.sqrt(float(np.sum(X[i] ** 2)))
            if norm > 0:
                X[i] /= norm
        self.X = X
        self.core_sets = [set(r["core"]) for r in self.recipes]
        self.all_sets = [set(c for ing in r["ingredients"] for c in ing["canonical"])
                         for r in self.recipes]

    # --- query helpers -------------------------------------------------------
    def normalize_list(self, items) -> tuple[list[str], list[dict], list[str]]:
        """Returns (canonical names in input order, corrections, unknown inputs)."""
        seen, out, corrections, unknown = set(), [], [], []
        for raw in items or []:
            res = self.normalizer.normalize(raw)
            c = res["canonical"]
            if c is None:
                if res["kind"] != "empty":
                    unknown.append(raw)
                continue
            if res["kind"] in ("fuzzy", "synonym", "descriptor") and clean_text(raw) != c:
                corrections.append({"input": raw, "canonical": c, "kind": res["kind"]})
            if c not in seen:
                seen.add(c)
                out.append(c)
        return out, corrections, unknown

    def exclusion_set(self, items) -> set[str]:
        blocked = set()
        for raw in items or []:
            t = clean_text(raw)
            fam = FAMILY_WORDS.get(t)
            if fam:
                for name, ing in self.ingredients.items():
                    if fam == "meat":
                        if ing["animal"] == "meat":
                            blocked.add(name)
                    elif fam in ing["allergens"]:
                        blocked.add(name)
                continue
            c = self.normalizer.normalize(raw)["canonical"]
            if c:
                blocked.add(c)
        return blocked

    def pantry_vector(self, pantry: list[str], expiring: set[str], leftover: bool) -> np.ndarray:
        v = np.zeros(len(self.vocab))
        for t in pantry:
            j = self.col.get(t)
            if j is None:
                continue
            w = EXPIRING_WEIGHT if (leftover and t in expiring) else 1.0
            v[j] = w * self.idf[j]
        norm = math.sqrt(float(np.sum(v ** 2)))
        return v / norm if norm > 0 else v

    def passes(self, i: int, diet, max_time, method, blocked: set[str]) -> bool:
        r = self.recipes[i]
        if diet and diet != "Non-vegetarian" and diet not in r["diets"]:
            return False
        if max_time is not None and r["time_min"] > max_time:
            return False
        if method and r["method"] != method:
            return False
        if blocked and (self.all_sets[i] & blocked):
            return False
        return True

    def item_sim(self, a: int, b: int) -> float:
        return float(np.dot(self.X[a], self.X[b]))


def active_weights(weights: dict, occasion) -> dict:
    w = {k: float(weights.get(k, 0.0)) for k in ("sim", "cov", "occ")}
    if not occasion:
        w["occ"] = 0.0
    total = w["sim"] + w["cov"] + w["occ"]
    return {k: (v / total if total > 0 else 0.0) for k, v in w.items()}


def _score_all(index: RecipeIndex, idxs, pvec, pset, occasion, w):
    sims = index.X[idxs] @ pvec if len(idxs) else np.zeros(0)
    rows = []
    for k, i in enumerate(idxs):
        r = index.recipes[i]
        core = index.core_sets[i]
        sim = float(sims[k])
        cov = (len(core & pset) / len(core)) if core else 1.0
        occ = 1.0 if (occasion and occasion in r["occasions"]) else 0.0
        score = w["sim"] * sim + w["cov"] * cov + w["occ"] * occ
        rows.append({"i": i, "id": r["id"], "sim": sim, "cov": cov, "occ": occ, "score": score})
    return rows


def _mmr(index: RecipeIndex, ranked: list[dict], k: int, lam: float, use_mmr: bool) -> list[dict]:
    pool = ranked[:CANDIDATE_POOL]
    if not use_mmr:
        return pool[:k]
    chosen, rest = [], list(pool)
    while rest and len(chosen) < k:
        best, best_key = None, None
        for c in rest:
            red = max((index.item_sim(c["i"], s["i"]) for s in chosen), default=0.0)
            val = lam * c["score"] - (1.0 - lam) * red
            key = (-q(val), -q(c["score"]), c["id"])
            if best_key is None or key < best_key:
                best, best_key = c, key
        chosen.append(best)
        rest.remove(best)
    return chosen


def _rank(rows: list[dict]) -> list[dict]:
    return sorted(rows, key=lambda r: (-q(r["score"]), r["id"]))


def _decorate(index: RecipeIndex, rows, pset, w):
    out = []
    for r in rows:
        rec = index.recipes[r["i"]]
        core = rec["core"]
        out.append({
            "id": rec["id"], "name": rec["name"],
            "score": q(r["score"]), "sim": q(r["sim"]), "cov": q(r["cov"]), "occ": r["occ"],
            "parts": {"sim": q(w["sim"] * r["sim"]), "cov": q(w["cov"] * r["cov"]),
                      "occ": q(w["occ"] * r["occ"])},
            "matched": [t for t in core if t in pset],
            "missing": [t for t in core if t not in pset],
        })
    return out


def recommend(index: RecipeIndex, pantry=(), diet=None, occasion=None, max_time=None,
              method=None, exclude=(), expiring=(), leftover=False, k=5,
              weights=None, use_mmr=True, mmr_lambda=MMR_LAMBDA) -> dict:
    """Top-k recipes for a pantry. Diet, time, method and exclusions are hard filters."""
    w = active_weights(weights or DEFAULT_WEIGHTS, occasion)
    p_list, corrections, unknown = index.normalize_list(pantry)
    exp_list, _, _ = index.normalize_list(expiring)
    pset, eset = set(p_list), set(exp_list) & set(p_list)
    blocked = index.exclusion_set(exclude)
    pvec = index.pantry_vector(p_list, eset, leftover)

    def run(mt, me):
        idxs = [i for i in range(len(index.recipes)) if index.passes(i, diet, mt, me, blocked)]
        rows = [r for r in _score_all(index, idxs, pvec, pset, occasion, w) if r["sim"] > 0]
        return rows

    base = {"pantry": p_list, "corrections": corrections, "unknown": unknown,
            "blocked": sorted(blocked), "weights": {k2: q(v) for k2, v in w.items()}}

    rows = run(max_time, method)
    if rows:
        top = _mmr(index, _rank(rows), k, mmr_lambda, use_mmr)
        return {**base, "status": "ok", "relaxed": None, "suggestion": None,
                "results": _decorate(index, top, pset, w)}

    # Nothing matched: try relaxing one soft hard-filter (time or method). Diet and
    # exclusions are never relaxed because they protect the user.
    options = []
    if max_time is not None:
        options.append(("time", run(None, method)))
    if method:
        options.append(("method", run(max_time, None)))
    options = [o for o in options if o[1]]
    if options:
        name, rows = max(options, key=lambda o: len(o[1]))   # first one wins a tie
        top = _mmr(index, _rank(rows), k, mmr_lambda, use_mmr)
        res = _decorate(index, top, pset, w)
        if name == "time":
            need = max(index.recipes[r["i"]]["time_min"] for r in top)
            relaxed = {"filter": "time", "from": max_time, "to": need}
            msg = f"Nothing fits in {max_time} min. Allow up to {need} min to cook these."
        else:
            relaxed = {"filter": "method", "from": method, "to": None}
            msg = f"No {method} recipe uses these. Switch method to Any to see these."
        return {**base, "status": "relaxed", "relaxed": relaxed, "suggestion": msg, "results": res}

    # Still nothing: show the five easiest recipes that respect diet and exclusions.
    idxs = [i for i in range(len(index.recipes)) if index.passes(i, diet, max_time, method, blocked)]
    if not idxs:
        idxs = [i for i in range(len(index.recipes)) if index.passes(i, diet, None, None, blocked)]
    rows = _score_all(index, idxs, pvec, pset, occasion, w)
    rows.sort(key=lambda r: (-r["occ"], len(index.core_sets[r["i"]]),
                             index.recipes[r["i"]]["time_min"], r["id"]))
    msg = ("None of your ingredients appear in our recipes yet. Add a common one such as "
           "onion, tomato or paneer, or loosen the time limit.")
    return {**base, "status": "no_match", "relaxed": None, "suggestion": msg,
            "results": _decorate(index, rows[:k], pset, w)}


def diet_ok(index: RecipeIndex, recipe: dict, diet: str | None) -> bool:
    """Independent diet check straight from ingredient flags (used by the evaluation)."""
    if not diet or diet == "Non-vegetarian":
        return True
    animals = {index.ingredients[c]["animal"] for ing in recipe["ingredients"] for c in ing["canonical"]}
    jain_bad = any(index.ingredients[c]["jain_avoid"] for ing in recipe["ingredients"]
                   for c in ing["canonical"])
    if diet == "Vegan":
        return animals <= {"none"}
    if diet == "Vegetarian":
        return animals <= {"none", "dairy", "honey"}
    if diet == "Eggetarian":
        return animals <= {"none", "dairy", "honey", "egg"}
    if diet == "Jain":
        return animals <= {"none", "dairy"} and not jain_bad
    return False


if __name__ == "__main__":
    idx = RecipeIndex(load_data())
    out = recommend(idx, ["bell peppers", "cottage cheese", "spinach", "yogurt"],
                    diet="Vegetarian", occasion="Quick weekday", max_time=30, method="simple")
    for r in out["results"]:
        print(f"{r['score']*100:5.1f}%  {r['name']}  missing: {', '.join(r['missing']) or '-'}")
