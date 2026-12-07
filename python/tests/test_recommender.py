"""Ten tests for python/recommender.py. app/tests/recommender.test.js runs the same cases in JS."""
import json
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import recommender as R  # noqa: E402

PANTRIES = json.loads((ROOT / "python" / "evaluation" / "pantries.json").read_text())


def spec(pid):
    p = next(x for x in PANTRIES if x["id"] == pid)
    return {k: v for k, v in p.items() if k not in ("id", "name")}


@pytest.fixture(scope="module")
def idx():
    return R.RecipeIndex(R.load_data())


def test_normalizer_fixes_typos_and_merges_synonyms(idx):
    n = idx.normalizer
    typos = {"tomatoe": "tomato", "onoin": "onion", "paner": "paneer",
             "capsicm": "bell pepper", "corriander": "coriander"}
    for raw, want in typos.items():
        res = n.normalize(raw)
        assert res["canonical"] == want and res["kind"] == "fuzzy", raw
    synonyms = {"capsicum": "bell pepper", "curd": "yogurt", "cottage cheese": "paneer",
                "Bell Peppers": "bell pepper", "red capsicum": "bell pepper"}
    for raw, want in synonyms.items():
        assert n.normalize(raw)["canonical"] == want, raw
    for nonsense in ("sumac", "dragon fruit", "kombucha"):
        assert n.normalize(nonsense)["canonical"] is None, nonsense


def test_tfidf_matches_sklearn(idx):
    from sklearn.feature_extraction.text import TfidfVectorizer
    vec = TfidfVectorizer(analyzer=lambda doc: doc, vocabulary=idx.vocab, smooth_idf=True, norm="l2")
    X = vec.fit_transform([r["core"] for r in idx.recipes]).toarray()
    assert np.allclose(X, idx.X, atol=1e-12)
    assert np.allclose(np.linalg.norm(idx.X, axis=1), 1.0)


def test_diet_is_a_hard_filter(idx):
    violations = 0
    for p in PANTRIES:
        for diet in R.DIETS:
            s = {**spec(p["id"]), "diet": diet}
            for r in R.recommend(idx, **s)["results"]:
                violations += not R.diet_ok(idx, idx.recipes[idx.by_id[r["id"]]], diet)
    assert violations == 0


def test_time_and_method_are_hard_filters(idx):
    for p in PANTRIES:
        s = spec(p["id"])
        out = R.recommend(idx, **s)
        if out["status"] != "ok":
            continue
        for r in out["results"]:
            rec = idx.recipes[idx.by_id[r["id"]]]
            assert rec["time_min"] <= s["max_time"]
            if s["method"]:
                assert rec["method"] == s["method"]


def test_exclusions_block_whole_allergen_groups(idx):
    out = R.recommend(idx, **spec("festive"))
    for r in out["results"]:
        rec = idx.recipes[idx.by_id[r["id"]]]
        cats = {a for ing in rec["ingredients"] for c in ing["canonical"]
                for a in idx.ingredients[c]["allergens"]}
        assert "nuts" not in cats
    blocked = idx.exclusion_set(["peanuts"])
    assert {"peanuts", "peanut butter"} <= blocked
    out = R.recommend(idx, pantry=["banana", "milk"], exclude=["peanuts"], k=10)
    assert all("peanut butter" not in idx.all_sets[idx.by_id[r["id"]]] for r in out["results"])


def test_quick_vegetarian_dinner_gets_relevant_dishes_with_explained_scores(idx):
    out = R.recommend(idx, **spec("veg_dinner"))
    assert out["status"] == "ok" and len(out["results"]) == 5
    assert {c["canonical"] for c in out["corrections"]} >= {"paneer", "bell pepper"}
    for r in out["results"]:
        assert len(r["matched"]) >= 2
        assert abs(sum(r["parts"].values()) - r["score"]) < 1e-9
        assert 0.0 <= r["score"] <= 1.0
    names = [r["name"] for r in out["results"]]
    assert any("Paneer" in n for n in names)


def _ils(idx, results):
    ids = [idx.by_id[r["id"]] for r in results]
    pairs = [(a, b) for i, a in enumerate(ids) for b in ids[i + 1:]]
    return sum(idx.item_sim(a, b) for a, b in pairs) / max(len(pairs), 1)


def test_mmr_reduces_near_duplicates(idx):
    better = 0
    for pid in ("veg_dinner", "party", "leftover", "typos", "vegan"):
        with_mmr = R.recommend(idx, **spec(pid))["results"]
        without = R.recommend(idx, **spec(pid), use_mmr=False)["results"]
        assert _ils(idx, with_mmr) <= _ils(idx, without) + 1e-12
        better += _ils(idx, with_mmr) < _ils(idx, without) - 1e-9
    assert better >= 1


def test_no_match_returns_closest_five_with_suggestion(idx):
    out = R.recommend(idx, **spec("nomatch"))
    assert out["status"] == "no_match"
    assert len(out["results"]) == 5
    assert set(out["unknown"]) == {"dragon fruit", "kombucha", "seaweed"}
    assert "Add a common one" in out["suggestion"]
    for r in out["results"]:
        assert R.diet_ok(idx, idx.recipes[idx.by_id[r["id"]]], "Vegetarian")


def test_relax_one_filter_when_time_is_too_tight(idx):
    out = R.recommend(idx, pantry=["khoa", "sabudana"], diet="Vegetarian", max_time=20)
    assert out["status"] == "relaxed"
    assert out["relaxed"]["filter"] == "time" and out["relaxed"]["to"] > 20
    assert "Allow up to" in out["suggestion"]
    for r in out["results"]:
        rec = idx.recipes[idx.by_id[r["id"]]]
        assert rec["time_min"] <= out["relaxed"]["to"]
        assert "Vegetarian" in rec["diets"]


def test_leftover_first_boosts_expiring_ingredients(idx):
    base = dict(pantry=["cooked rice", "egg", "spinach", "tomato", "onion"], diet="Eggetarian", k=5)
    plain = R.recommend(idx, **base)
    boosted = R.recommend(idx, **base, expiring=["cooked rice"], leftover=True)
    uses = lambda res: sum("cooked rice" in r["matched"] for r in res["results"])  # noqa: E731
    assert uses(boosted) > uses(plain)
    assert uses(boosted) >= 3
