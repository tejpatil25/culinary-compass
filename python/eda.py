"""Exploratory data analysis of data/recipes.json. Saves charts to docs/figures/ and
returns the summary tables (used by notebooks/02_eda.ipynb and the report).

Run:  python python/eda.py
"""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402
import seaborn as sns  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FIG = ROOT / "docs" / "figures"

# Chart styling: text in the app's brown inks, one hue per single-series chart, recessive grid.
INK, INK2, GRID = "#51271D", "#7A5A50", "#EADBD3"
RED, SAFFRON, OLIVE = "#CB2127", "#E79A16", "#788A3C"   # validated categorical order (dataviz validator)


def style():
    sns.set_theme(style="whitegrid")
    plt.rcParams.update({
        "figure.facecolor": "white", "axes.facecolor": "white", "axes.edgecolor": GRID,
        "axes.labelcolor": INK, "xtick.color": INK2, "ytick.color": INK, "text.color": INK,
        "grid.color": GRID, "grid.linewidth": 0.8, "axes.titleweight": "bold", "axes.titlesize": 13,
        "axes.titlelocation": "left", "font.size": 10.5, "savefig.dpi": 160, "savefig.bbox": "tight",
    })


def frame(data: dict) -> pd.DataFrame:
    rows = []
    for r in data["recipes"]:
        rows.append({
            "id": r["id"], "name": r["name"], "cuisine": r["cuisine"], "course": r["course"],
            "diet": r["diet"], "jain_friendly": "Jain" in r["diets"], "time_min": r["time_min"],
            "method": r["method"], "difficulty": r["difficulty"], "servings": r["servings"],
            "n_ingredients": len(r["ingredients"]), "n_core": len(r["core"]), "n_steps": len(r["steps"]),
            "kcal": r["nutrition"]["kcal"], "protein_g": r["nutrition"]["protein_g"],
            "occasions": r["occasions"],
        })
    return pd.DataFrame(rows)


def hbar(ax, series: pd.Series, color: str, title: str, xlabel: str):
    s = series.sort_values()
    ax.barh(s.index, s.values, color=color, height=0.72, edgecolor="white", linewidth=2)
    for y, v in enumerate(s.values):
        ax.text(v + max(s.values) * 0.01, y, str(int(v)), va="center", color=INK2, fontsize=9)
    ax.set_title(title)
    ax.set_xlabel(xlabel)
    ax.grid(axis="y", visible=False)
    ax.set_xlim(0, max(s.values) * 1.12)
    sns.despine(ax=ax, left=True, bottom=False)


def run(save: bool = True) -> dict:
    style()
    data = json.loads((ROOT / "data" / "recipes.json").read_text())
    df = frame(data)
    FIG.mkdir(parents=True, exist_ok=True)
    out = {"df": df}

    # 1. most common ingredients (core only: pantry basics excluded)
    counts = Counter(t for r in data["recipes"] for t in r["core"])
    top = pd.Series(dict(counts.most_common(20)))
    out["top_ingredients"] = top
    fig, ax = plt.subplots(figsize=(7.5, 6))
    hbar(ax, top, RED, "20 most common ingredients", "Number of recipes using it (pantry basics excluded)")
    if save:
        fig.savefig(FIG / "eda_top_ingredients.png")
    plt.close(fig)

    # 2. cuisine and diet split
    out["cuisine"] = df["cuisine"].value_counts()
    out["diet"] = df["diet"].value_counts()
    fig, axes = plt.subplots(1, 2, figsize=(11, 3.8))
    hbar(axes[0], out["cuisine"], OLIVE, "Recipes by cuisine", "Recipes")
    hbar(axes[1], out["diet"], OLIVE, "Recipes by diet (strictest label)", "Recipes")
    fig.tight_layout(w_pad=3)
    if save:
        fig.savefig(FIG / "eda_cuisine_diet.png")
    plt.close(fig)

    # 3. time distribution
    bins = [0, 10, 15, 20, 25, 30, 45, 60, 90, 2000]
    labels = ["≤10", "11–15", "16–20", "21–25", "26–30", "31–45", "46–60", "61–90", ">90"]
    out["time_bins"] = pd.cut(df["time_min"], bins=bins, labels=labels).value_counts().reindex(labels)
    fig, ax = plt.subplots(figsize=(8, 3.6))
    ax.bar(labels, out["time_bins"].values, color=RED, width=0.75, edgecolor="white", linewidth=2)
    for x, v in enumerate(out["time_bins"].values):
        ax.text(x, v + 1, str(int(v)), ha="center", color=INK2, fontsize=9)
    ax.set_title("Total cooking time (minutes)")
    ax.set_ylabel("Recipes")
    ax.grid(axis="x", visible=False)
    sns.despine(ax=ax, left=True)
    if save:
        fig.savefig(FIG / "eda_time.png")
    plt.close(fig)

    # 4. occasions and derived method
    occ = Counter(o for r in data["recipes"] for o in r["occasions"])
    out["occasions"] = pd.Series({o: occ.get(o, 0) for o in data["meta"]["occasions"]})
    out["method"] = df["method"].value_counts().reindex(["simple", "medium", "elaborate"])
    fig, axes = plt.subplots(1, 2, figsize=(11, 3.8), gridspec_kw={"width_ratios": [1.6, 1]})
    hbar(axes[0], out["occasions"], SAFFRON, "Recipes per occasion (a recipe can have several)", "Recipes")
    hbar(axes[1], out["method"], SAFFRON, "Method derived from steps and time", "Recipes")
    fig.tight_layout(w_pad=3)
    if save:
        fig.savefig(FIG / "eda_occasion_method.png")
    plt.close(fig)

    out["summary"] = {
        "recipes": int(len(df)),
        "beverages": int((df["course"] == "Beverage").sum()),
        "jain_friendly": int(df["jain_friendly"].sum()),
        "median_time_min": float(df["time_min"].median()),
        "median_core_ingredients": float(df["n_core"].median()),
        "median_steps": float(df["n_steps"].median()),
        "median_kcal": float(df["kcal"].median()),
        "distinct_core_ingredients": len(counts),
    }
    return out


if __name__ == "__main__":
    res = run()
    print(json.dumps(res["summary"], indent=2))
    print(res["cuisine"].to_string())
    print(res["diet"].to_string())
