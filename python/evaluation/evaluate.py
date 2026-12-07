"""Offline evaluation of the recommender on the 10 test pantries (pantries.json).

Metrics
  precision@5   share of the top 5 that are relevant (oracle below)
  coverage@5    share of the user's recognised pantry items used by at least one of the top 5
  catalogue coverage   distinct recipes recommended across all pantries / all recipes
  diet violations      recommended recipes that break the requested diet, re-checked from
                       ingredient flags independently of the recipe's stored diet labels
  ILS@5         intra-list similarity (mean pairwise TF-IDF cosine of the top 5; lower = more varied)
  latency       median Python time per query (browser latency comes from the Playwright run)

Relevance oracle (written before tuning, documented as a limitation): a recipe is relevant to a
pantry when it passes all hard filters, uses at least min(2, |pantry|) of the pantry items,
needs at most 3 extra non-basic ingredients, and suits the requested occasion if one was set.

Ablation: TF-IDF only -> + occasion bonus -> + coverage (full model). MMR is on for all three.
Run:  python python/evaluation/evaluate.py
"""
from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "python"))
import recommender as R  # noqa: E402

CONFIGS = {
    "TF-IDF only": {"weights": {"sim": 1.0, "cov": 0.0, "occ": 0.0}},
    "+ occasion bonus": {"weights": {"sim": 0.55, "cov": 0.0, "occ": 0.15}},
    "+ coverage (full)": {"weights": dict(R.DEFAULT_WEIGHTS)},
}
MAX_EXTRA = 3


def spec(p):
    return {k: v for k, v in p.items() if k not in ("id", "name")}


def relevant(idx, i, p, pantry_set):
    r = idx.recipes[i]
    blocked = idx.exclusion_set(p["exclude"])
    if not idx.passes(i, p["diet"], p["max_time"], p["method"], blocked):
        return False
    core = idx.core_sets[i]
    used = len(core & pantry_set)
    if used < min(2, len(pantry_set)) or used == 0:
        return False
    if len(core - pantry_set) > MAX_EXTRA:
        return False
    if p["occasion"] and p["occasion"] not in r["occasions"]:
        return False
    return True


def ils(idx, ids):
    rows = [idx.by_id[x] for x in ids]
    pairs = [(a, b) for n, a in enumerate(rows) for b in rows[n + 1:]]
    return sum(idx.item_sim(a, b) for a, b in pairs) / len(pairs) if pairs else 0.0


def evaluate(idx=None, pantries=None):
    idx = idx or R.RecipeIndex(R.load_data())
    pantries = pantries or json.loads((HERE / "pantries.json").read_text())
    per_pantry, ablation, by_config = [], {}, {}
    for name, cfg in CONFIGS.items():
        rows = []
        for p in pantries:
            out = R.recommend(idx, **spec(p), weights=cfg["weights"])
            pset = set(out["pantry"])
            rel_all = [i for i in range(len(idx.recipes)) if relevant(idx, i, p, pset)]
            ids = [r["id"] for r in out["results"]]
            hits = [relevant(idx, idx.by_id[x], p, pset) for x in ids]
            used = set().union(*[set(r["matched"]) for r in out["results"]]) if out["results"] else set()
            rows.append({
                "pantry": p["id"], "name": p["name"], "status": out["status"],
                "relevant_in_catalogue": len(rel_all),
                "precision@5": (sum(hits) / 5) if rel_all else None,
                "ideal_precision@5": (min(5, len(rel_all)) / 5) if rel_all else None,
                "coverage@5": (len(used) / len(pset)) if pset else None,
                "ils@5": ils(idx, ids),
                "top5": [r["name"] for r in out["results"]],
                "diet_violations": sum(not R.diet_ok(idx, idx.recipes[idx.by_id[x]], p["diet"]) for x in ids),
            })
        by_config[name] = {r["pantry"]: r["precision@5"] for r in rows}
        scored = [r for r in rows if r["precision@5"] is not None]
        cov = [r for r in rows if r["coverage@5"] is not None]
        ablation[name] = {
            "mean_precision@5": statistics.mean(r["precision@5"] for r in scored),
            "mean_coverage@5": statistics.mean(r["coverage@5"] for r in cov),
            "mean_ils@5": statistics.mean(r["ils@5"] for r in rows),
            "pantries_scored": len(scored),
        }
        if name == "+ coverage (full)":
            per_pantry = rows

    # MMR effect on the full model
    no_mmr = [R.recommend(idx, **spec(p), use_mmr=False) for p in pantries]
    ils_no_mmr = statistics.mean(ils(idx, [r["id"] for r in o["results"]]) for o in no_mmr)
    prec_no_mmr = []
    for p, o in zip(pantries, no_mmr):
        pset = set(o["pantry"])
        if any(relevant(idx, i, p, pset) for i in range(len(idx.recipes))):
            prec_no_mmr.append(sum(relevant(idx, idx.by_id[r["id"]], p, pset) for r in o["results"]) / 5)

    # MMR trade-off: lambda sweep (the shipped lambda, 0.75, was fixed before evaluation)
    sweep = []
    for lam in (1.0, 0.9, 0.75, 0.6, 0.5):
        precs, ilss = [], []
        for p in pantries:
            o = R.recommend(idx, **spec(p), mmr_lambda=lam)
            pset = set(o["pantry"])
            ilss.append(ils(idx, [r["id"] for r in o["results"]]))
            if any(relevant(idx, i, p, pset) for i in range(len(idx.recipes))):
                precs.append(sum(relevant(idx, idx.by_id[r["id"]], p, pset) for r in o["results"]) / 5)
        sweep.append({"lambda": lam, "mean_precision@5": statistics.mean(precs), "mean_ils@5": statistics.mean(ilss)})

    full = ablation["+ coverage (full)"]
    all_ids = {t for r in per_pantry for t in r["top5"]}
    recs = sum(len(r["top5"]) for r in per_pantry)
    violations = sum(r["diet_violations"] for r in per_pantry)

    # Diet violations across every diet for every pantry (stress test, 50 queries)
    stress_total = stress_bad = 0
    for p in pantries:
        for d in R.DIETS:
            o = R.recommend(idx, **{**spec(p), "diet": d})
            for r in o["results"]:
                stress_total += 1
                stress_bad += not R.diet_ok(idx, idx.recipes[idx.by_id[r["id"]]], d)

    # Python latency
    times = []
    for _ in range(5):
        for p in pantries:
            t0 = time.perf_counter()
            R.recommend(idx, **spec(p))
            times.append((time.perf_counter() - t0) * 1000)

    browser = None
    e2e = HERE / "e2e_results.json"
    if e2e.exists():
        browser = json.loads(e2e.read_text()).get("latency_ms")

    names = list(CONFIGS)
    steps = [{"from": a, "to": b,
              "delta_precision@5": ablation[b]["mean_precision@5"] - ablation[a]["mean_precision@5"],
              "delta_coverage@5": ablation[b]["mean_coverage@5"] - ablation[a]["mean_coverage@5"]}
             for a, b in zip(names, names[1:])]
    return {
        "per_pantry": per_pantry,
        "ablation": ablation,
        "ablation_steps": steps,
        "precision_by_config": by_config,
        "mmr": {"ils_with_mmr": full["mean_ils@5"], "ils_without_mmr": ils_no_mmr,
                "precision_without_mmr": statistics.mean(prec_no_mmr), "lambda_sweep": sweep},
        "summary": {
            "mean_precision@5": full["mean_precision@5"],
            "mean_coverage@5": full["mean_coverage@5"],
            "catalogue_coverage": len(all_ids) / len(idx.recipes),
            "diet_violation_rate": violations / recs if recs else 0.0,
            "diet_stress_queries": len(pantries) * len(R.DIETS),
            "diet_stress_violation_rate": stress_bad / stress_total if stress_total else 0.0,
            "python_median_latency_ms": statistics.median(times),
            "browser_median_latency_ms": browser["median_all"] if browser else None,
        },
    }


def charts(res, fig_dir=ROOT / "docs" / "figures"):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import seaborn as sns
    sys.path.insert(0, str(ROOT / "python"))
    import eda
    eda.style()
    fig_dir.mkdir(parents=True, exist_ok=True)
    colors = [eda.RED, eda.SAFFRON, eda.OLIVE]
    names = list(CONFIGS)

    # average precision@5 per configuration
    vals = [res["ablation"][n]["mean_precision@5"] for n in names]
    fig, ax = plt.subplots(figsize=(7, 3.2))
    ax.barh(names[::-1], vals[::-1], color=colors[::-1], height=0.6, edgecolor="white", linewidth=2)
    for y, v in enumerate(vals[::-1]):
        ax.text(v + 0.01, y, f"{v:.3f}", va="center", color=eda.INK, fontsize=10, fontweight="bold")
    ax.set_xlim(0, 1.05)
    n_scored = res["ablation"][names[-1]]["pantries_scored"]
    ax.set_xlabel(f"Mean precision@5 over the {n_scored} pantries the oracle can judge")
    ax.set_title("Ablation: each scoring term adds precision")
    ax.grid(axis="y", visible=False)
    sns.despine(ax=ax, left=True)
    fig.savefig(fig_dir / "eval_ablation.png")
    plt.close(fig)

    # precision@5 per pantry for the full model vs TF-IDF only
    base = res["precision_by_config"]["TF-IDF only"]
    rows = [r for r in res["per_pantry"] if r["precision@5"] is not None]
    labels = [r["name"] for r in rows]
    full = [r["precision@5"] for r in rows]
    tfidf = [base[r["pantry"]] for r in rows]
    fig, ax = plt.subplots(figsize=(8.5, 5))
    y = range(len(rows))
    ax.barh([i + 0.2 for i in y], tfidf, height=0.38, color=eda.RED, edgecolor="white", linewidth=2, label="TF-IDF only")
    ax.barh([i - 0.2 for i in y], full, height=0.38, color=eda.OLIVE, edgecolor="white", linewidth=2, label="Full model")
    ax.set_yticks(list(y), labels)
    ax.invert_yaxis()
    ax.set_xlim(0, 1.05)
    ax.set_xlabel("precision@5")
    ax.set_title("precision@5 per test pantry")
    handles, leg_labels = ax.get_legend_handles_labels()
    ax.legend(handles[::-1], leg_labels[::-1], loc="lower right", frameon=False)   # same order as the bars
    ax.grid(axis="y", visible=False)
    sns.despine(ax=ax, left=True)
    fig.savefig(fig_dir / "eval_precision_per_pantry.png")
    plt.close(fig)


def markdown(res) -> str:
    s = res["summary"]
    lines = ["| Pantry | Status | Relevant in catalogue | precision@5 | best possible | coverage@5 | Top match |",
             "|---|---|---|---|---|---|---|"]
    for r in res["per_pantry"]:
        p = "n/a" if r["precision@5"] is None else f"{r['precision@5']:.2f}"
        ideal = "n/a" if r["ideal_precision@5"] is None else f"{r['ideal_precision@5']:.2f}"
        cov = "n/a" if r["coverage@5"] is None else f"{r['coverage@5']:.2f}"
        lines.append(f"| {r['name']} | {r['status']} | {r['relevant_in_catalogue']} | {p} | {ideal} | {cov} | {r['top5'][0]} |")
    lines += ["", "| Configuration | mean precision@5 | change | mean coverage@5 | change | mean ILS@5 |", "|---|---|---|---|---|---|"]
    prev = None
    for n, a in res["ablation"].items():
        dp = "" if prev is None else f"{a['mean_precision@5'] - prev['mean_precision@5']:+.3f}"
        dc = "" if prev is None else f"{a['mean_coverage@5'] - prev['mean_coverage@5']:+.3f}"
        lines.append(f"| {n} | {a['mean_precision@5']:.3f} | {dp} | {a['mean_coverage@5']:.3f} | {dc} | {a['mean_ils@5']:.3f} |")
        prev = a
    lines += ["", f"- Mean precision@5 (full model): **{s['mean_precision@5']:.3f}**",
              f"- Mean coverage@5: **{s['mean_coverage@5']:.3f}**",
              f"- Catalogue coverage (distinct recipes in all top-5 lists): {s['catalogue_coverage']:.3f}",
              f"- Diet-violation rate: **{s['diet_violation_rate']:.3f}** (stress test over {s['diet_stress_queries']} pantry x diet queries: {s['diet_stress_violation_rate']:.3f})",
              f"- MMR: ILS@5 {res['mmr']['ils_without_mmr']:.3f} without, {res['mmr']['ils_with_mmr']:.3f} with (precision@5 without MMR {res['mmr']['precision_without_mmr']:.3f})",
              "", "| MMR lambda | mean precision@5 | mean ILS@5 |", "|---|---|---|"] + [
              f"| {x['lambda']:.2f}{' (no MMR)' if x['lambda'] == 1.0 else ' (shipped)' if x['lambda'] == 0.75 else ''} | {x['mean_precision@5']:.3f} | {x['mean_ils@5']:.3f} |" for x in res["mmr"]["lambda_sweep"]] + ["",
              f"- Median latency: Python {s['python_median_latency_ms']:.2f} ms" +
              (f", browser {s['browser_median_latency_ms']:.2f} ms" if s["browser_median_latency_ms"] is not None else "")]
    return "\n".join(lines)


if __name__ == "__main__":
    res = evaluate()
    (HERE / "results.json").write_text(json.dumps(res, indent=2))
    md = markdown(res)
    (HERE / "results.md").write_text("# Evaluation results\n\n" + md + "\n")
    charts(res)
    print(md)
