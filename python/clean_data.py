"""Clean the hand-written recipe cards in data/raw/ and export data/recipes.json.

Steps
 1. Parse the cards into a raw table (one row per recipe, values exactly as typed).
 2. Standardise cuisine, course, diet, difficulty and servings labels.
 3. Convert free-text times ("1 hr 10 min", "45 minutes") to minutes.
 4. Parse every ingredient line with regex: quantity, range, unit, item, note.
 5. Map items to canonical ingredients (synonyms such as capsicum = bell pepper,
    curd = yogurt), splitting compounds like "ginger garlic paste".
 6. Derive diets from ingredient flags, occasions from course + tags + time,
    cooking method from steps + time, step timers, and nutrition per serving.
 7. Export recipes.json, the raw table, and a cleaning report.

Run:  python python/clean_data.py
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from recommender import Normalizer, OCCASIONS, clean_text  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT_JSON = ROOT / "data" / "recipes.json"
OUT_RAW_TABLE = RAW / "recipes_raw_table.csv"
REPORT = ROOT / "python" / "evaluation" / "cleaning_report.json"

CUISINE_MAP = {
    "indian": "Indian", "italian": "Continental", "french": "Continental",
    "continental": "Continental", "indo-chinese": "Chinese", "chinese": "Chinese",
    "thai": "Thai", "middle eastern": "Mediterranean", "lebanese": "Mediterranean",
    "greek": "Mediterranean", "turkish": "Mediterranean", "mediterranean": "Mediterranean",
    "mexican": "Mexican", "tex-mex": "Mexican", "fusion": "Fusion",
}
COURSE_MAP = {
    "main course": "Main", "main": "Main", "breakfast": "Breakfast", "snack": "Snack",
    "starter": "Starter", "side": "Side", "salad": "Salad", "soup": "Soup",
    "dessert": "Dessert", "beverage": "Beverage", "smoothie": "Beverage",
    "mocktail": "Beverage", "juice": "Beverage", "dessert drink": "Beverage",
}
DIET_LABEL_MAP = {
    "veg": "Vegetarian", "vegetarian": "Vegetarian", "pure veg": "Vegetarian",
    "vegan": "Vegan", "non veg": "Non-vegetarian", "non-veg": "Non-vegetarian",
    "nonveg": "Non-vegetarian", "non vegetarian": "Non-vegetarian",
    "egg": "Eggetarian", "eggetarian": "Eggetarian", "contains egg": "Eggetarian",
}
TAG_MAP = {
    "quick weekday": "Quick weekday", "weekday": "Quick weekday", "quick": "Quick weekday",
    "breakfast": "Breakfast", "drinks": "Smoothies and drinks", "smoothie": "Smoothies and drinks",
    "party": "Party", "festive": "Festive", "festival": "Festive", "healthy": "Healthy",
    "evening snack": "Evening snacks", "snacks": "Evening snacks", "tea-time": "Evening snacks",
}
COURSE_OCCASION = {
    "Breakfast": "Breakfast", "Beverage": "Smoothies and drinks", "Snack": "Evening snacks",
    "Starter": "Evening snacks", "Dessert": "Festive", "Soup": "Healthy", "Salad": "Healthy",
}
QUICK_LIMIT_MIN = 40   # a "weekday" tag on anything slower than this is dropped

UNIT_ALIASES = {
    "g": "g", "gm": "g", "gms": "g", "gram": "g", "grams": "g", "kg": "kg", "kgs": "kg",
    "ml": "ml", "l": "l", "litre": "l", "litres": "l", "liter": "l", "liters": "l",
    "cup": "cup", "cups": "cup", "tbsp": "tbsp", "tablespoon": "tbsp", "tablespoons": "tbsp",
    "tsp": "tsp", "teaspoon": "tsp", "teaspoons": "tsp", "pinch": "pinch", "pinches": "pinch",
    "handful": "handful", "handfuls": "handful", "bunch": "bunch", "bunches": "bunch",
    "inch": "inch", "inches": "inch", "clove": "clove", "cloves": "clove", "can": "can",
    "cans": "can", "tin": "can", "scoop": "scoop", "scoops": "scoop", "pack": "pack",
    "packs": "pack", "packet": "pack", "packets": "pack", "slice": "slice", "slices": "slice",
    "piece": "piece", "pieces": "piece", "stalk": "stalk", "stalks": "stalk", "sheet": "sheet",
    "sheets": "sheet", "head": "head", "heads": "head", "sprig": "sprig", "sprigs": "sprig",
}
COMPOUNDS = {
    "ginger garlic paste": ["ginger", "garlic"],
    "ginger-garlic paste": ["ginger", "garlic"],
    "ginger green chilli paste": ["ginger", "green chilli"],
    "salt and pepper": ["salt", "black pepper"],
    "salt and black pepper": ["salt", "black pepper"],
}
FRACTIONS = {"½": " 1/2", "¼": " 1/4", "¾": " 3/4", "⅓": " 1/3", "⅔": " 2/3"}

QTY_RE = re.compile(r"^(\d+\s+\d+/\d+|\d+/\d+|\d+(?:\.\d+)?)(?:\s*(?:-|to)\s*(\d+(?:\.\d+)?))?\s*")
LEAD_RE = re.compile(r"^(?:a\s+)?(pinch|handful|few|dash)\s+(?:of\s+)?")
TRAIL_RE = re.compile(r"\s+(?:for|to|as|soaked|in|from|mixed|with|preferably)\b.*$")
TIMER_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:-|to)?\s*(?:\d+\s*)?(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b")


# ---------------------------------------------------------------------------
# 1. parse cards
# ---------------------------------------------------------------------------
def parse_cards(paths) -> pd.DataFrame:
    rows = []
    for path in paths:
        lines = [ln.rstrip("\n") for ln in open(path, encoding="utf-8")]
        i = 0
        while i < len(lines):
            ln = lines[i]
            if ln.startswith("# ") and ln.count("|") == 7 and not ln.startswith("# Format"):
                parts = [p.strip() for p in ln[2:].split("|")]
                ingredients = lines[i + 1].strip()
                steps = lines[i + 2].strip()
                rows.append({
                    "source_file": Path(path).name, "name": parts[0], "cuisine_raw": parts[1],
                    "course_raw": parts[2], "diet_raw": parts[3], "time_raw": parts[4],
                    "level_raw": parts[5], "serves_raw": parts[6], "tags_raw": parts[7],
                    "ingredients_raw": ingredients, "steps_raw": steps,
                })
                i += 3
            else:
                i += 1
    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# 2-3. standardise labels and time
# ---------------------------------------------------------------------------
def to_minutes(text: str) -> int:
    t = str(text).lower()
    hours = sum(float(h) for h in re.findall(r"(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b", t))
    mins = sum(float(m) for m in re.findall(r"(\d+)\s*(?:m|min|mins|minute|minutes)\b", t))
    if ":" in t and not hours and not mins:
        h, m = t.split(":")[:2]
        hours, mins = float(h), float(m)
    total = int(round(hours * 60 + mins))
    if total <= 0:
        raise ValueError(f"cannot read time: {text!r}")
    return total


def std_label(value: str, mapping: dict, field: str, log: list) -> str:
    key = clean_text(value) if field != "cuisine" else str(value).strip().lower()
    if key not in mapping:
        raise ValueError(f"unknown {field} label {value!r}")
    std = mapping[key]
    if value.strip() != std:
        log.append((field, value.strip(), std))
    return std


# ---------------------------------------------------------------------------
# 4-5. ingredient lines
# ---------------------------------------------------------------------------
def _num(s: str) -> float:
    s = s.strip()
    if " " in s:
        whole, frac = s.split()
        a, b = frac.split("/")
        return float(whole) + float(a) / float(b)
    if "/" in s:
        a, b = s.split("/")
        return float(a) / float(b)
    return float(s)


def strip_qty_unit(text: str):
    """Returns qty, qty_max, unit, rest."""
    s = text
    qty = qty_max = unit = None
    m = LEAD_RE.match(s)
    if m:
        unit = m.group(1)
        qty = None if unit == "few" else 1.0
        return qty, None, unit, s[m.end():]
    m = QTY_RE.match(s)
    if m:
        qty = _num(m.group(1))
        qty_max = float(m.group(2)) if m.group(2) else None
        s = s[m.end():]
        um = re.match(r"^([a-z]+)\.?(?:\s+|$)", s)
        if um and um.group(1) in UNIT_ALIASES:
            rest = s[um.end():]
            rest = re.sub(r"^of\s+", "", rest)
            if rest.strip():
                unit, s = UNIT_ALIASES[um.group(1)], rest
    return qty, qty_max, unit, s


def resolve(name: str, norm: Normalizer):
    """Canonical list for an item name. For 'a or b' every alternative is tried without
    typo correction first, so 'sumac or chaat masala' resolves to chaat masala rather than
    a fuzzy guess for 'sumac'."""
    alts = [strip_qty_unit(a.strip())[3] for a in name.split(" or ")]
    for fuzzy_ok in (False, True):
        for alt in alts:
            key = clean_text(alt)
            if key in COMPOUNDS:
                return COMPOUNDS[key], "compound"
            res = norm.normalize(alt, allow_fuzzy=fuzzy_ok)
            if res["canonical"]:
                return [res["canonical"]], res["kind"]
    return [], "unknown"


def parse_ingredient(line: str, norm: Normalizer) -> dict:
    raw = line.strip()
    s = raw.lower()
    for k, v in FRACTIONS.items():
        s = s.replace(k, v)
    s = s.strip()
    qty, qty_max, unit, rest = strip_qty_unit(s)
    item, _, note = rest.partition(",")
    item, note = item.strip(), note.strip()
    m = TRAIL_RE.search(item)
    if m:
        extra = item[m.start():].strip()
        item = item[:m.start()].strip()
        note = f"{extra}, {note}" if note else extra
    canonical, kind = resolve(item, norm)
    return {"raw": raw, "item": item, "note": note, "qty": qty, "qty_max": qty_max,
            "unit": unit, "canonical": canonical, "match": kind}


# ---------------------------------------------------------------------------
# 6. derived fields
# ---------------------------------------------------------------------------
def derive_diets(canon: list[str], table: dict) -> tuple[str, list[str]]:
    animals = {table[c]["animal"] for c in canon}
    jain_bad = any(table[c]["jain_avoid"] for c in canon)
    vegan = animals <= {"none"}
    veg = animals <= {"none", "dairy", "honey"}
    egg_ok = animals <= {"none", "dairy", "honey", "egg"}
    jain = animals <= {"none", "dairy"} and not jain_bad
    diets = ["Non-vegetarian"]
    if egg_ok:
        diets.append("Eggetarian")
    if veg:
        diets.append("Vegetarian")
    if vegan:
        diets.append("Vegan")
    if jain:
        diets.append("Jain")
    if not egg_ok:
        primary = "Non-vegetarian"
    elif "egg" in animals:
        primary = "Eggetarian"
    elif vegan:
        primary = "Vegan"
    else:
        primary = "Vegetarian"
    return primary, diets


def derive_method(time_min: int, n_steps: int) -> str:
    if time_min <= 25 and n_steps <= 5:
        return "simple"
    if time_min >= 60 or n_steps >= 7:
        return "elaborate"
    return "medium"


def step_timer(text: str):
    m = TIMER_RE.search(text.lower())
    if not m:
        return None
    n, unit = float(m.group(1)), m.group(2)
    if unit.startswith("s"):
        return int(round(n))
    if unit.startswith("h"):
        return int(round(n * 3600))
    return int(round(n * 60))


def grams(line: dict, ing: dict) -> float:
    qty, unit = line["qty"], line["unit"]
    if line["qty_max"] is not None and qty is not None:
        qty = (qty + line["qty_max"]) / 2
    cup = float(ing["g_per_cup"])
    each = float(ing["g_per_unit"])
    if qty is None:
        if unit == "pinch":
            return 0.3
        return 15.0 if ing["name"] in ("oil", "ghee") else 0.0
    table = {"g": 1, "kg": 1000, "ml": cup / 240, "l": cup * 1000 / 240, "cup": cup,
             "tbsp": cup / 16, "tsp": cup / 48, "pinch": 0.3 / max(qty, 1), "handful": 25,
             "bunch": 150, "inch": 6, "can": 400, "pack": 70, "few": 2}
    if unit in table:
        return qty * table[unit]
    return qty * each   # counts, cloves, slices, pieces, heads, scoops...


def nutrition(lines: list[dict], table: dict, servings: int) -> dict:
    tot = {"kcal": 0.0, "protein": 0.0, "carbs": 0.0, "fat": 0.0}
    for ln in lines:
        if not ln["canonical"]:
            continue
        share = 1.0 / len(ln["canonical"])
        for c in ln["canonical"]:
            ing = table[c]
            g = grams(ln, ing) * share
            for k in tot:
                tot[k] += g * float(ing[k]) / 100.0
    per = {k: v / max(servings, 1) for k, v in tot.items()}
    return {"kcal": int(round(per["kcal"])), "protein_g": round(per["protein"], 1),
            "carbs_g": round(per["carbs"], 1), "fat_g": round(per["fat"], 1)}


# ---------------------------------------------------------------------------
# tables
# ---------------------------------------------------------------------------
def load_ingredient_table() -> list[dict]:
    out = []
    with open(RAW / "ingredient_table.csv", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            out.append({
                "name": r["name"],
                "aliases": [a for a in r["synonyms"].split(";") if a],
                "category": r["category"], "animal": r["animal"],
                "jain_avoid": r["jain_avoid"] == "1", "staple": r["staple"] == "1",
                "allergens": [a for a in r["allergens"].split(";") if a],
                "kcal": float(r["kcal"]), "protein": float(r["protein"]),
                "carbs": float(r["carbs"]), "fat": float(r["fat"]),
                "g_per_unit": float(r["g_per_unit"]), "g_per_cup": float(r["g_per_cup"]),
            })
    return out


def load_substitutions(names: set[str]) -> list[dict]:
    rows = []
    with open(RAW / "substitutions.csv", encoding="utf-8") as fh:
        next(fh)
        for ln in fh:
            if not ln.strip():
                continue
            a, b, note = ln.rstrip("\n").split(",", 2)   # notes may contain commas
            if a not in names or b not in names:
                raise ValueError(f"substitution uses unknown ingredient: {a} -> {b}")
            rows.append({"ingredient": a, "substitute": b, "note": note.strip()})
    return rows


# ---------------------------------------------------------------------------
# main pipeline
# ---------------------------------------------------------------------------
def build(verbose: bool = True) -> dict:
    ingredients = load_ingredient_table()
    table = {i["name"]: i for i in ingredients}
    norm = Normalizer(ingredients)
    raw = parse_cards(sorted(RAW.glob("recipe_cards_*.txt")))
    raw.to_csv(OUT_RAW_TABLE, index=False)

    label_log, diet_fixes, tag_drops, unknown, fuzzy, dupes = [], [], [], [], [], []
    seen_names, recipes = set(), []
    match_kinds = Counter()

    for _, row in raw.iterrows():
        key = clean_text(row["name"])
        if key in seen_names:
            dupes.append(row["name"])
            continue
        seen_names.add(key)

        cuisine = std_label(row["cuisine_raw"], CUISINE_MAP, "cuisine", label_log)
        course = std_label(row["course_raw"], COURSE_MAP, "course", label_log)
        diet_label = std_label(row["diet_raw"], DIET_LABEL_MAP, "diet", label_log)
        difficulty = row["level_raw"].strip().capitalize()
        servings = int(re.findall(r"\d+", row["serves_raw"])[0])
        time_min = to_minutes(row["time_raw"])

        lines = [parse_ingredient(x, norm) for x in row["ingredients_raw"].split(";") if x.strip()]
        for ln in lines:
            match_kinds[ln["match"]] += 1
            if not ln["canonical"]:
                unknown.append((row["name"], ln["raw"]))
            if ln["match"] == "fuzzy":
                fuzzy.append((row["name"], ln["item"], ln["canonical"][0]))
        canon = [c for ln in lines for c in ln["canonical"]]
        core = sorted({c for c in canon if not table[c]["staple"]})

        steps_txt = [s.strip() for s in row["steps_raw"].lstrip(">").split(">") if s.strip()]
        steps = [{"text": s, "timer_sec": step_timer(s)} for s in steps_txt]

        primary, diets = derive_diets(canon, table)
        if primary != diet_label:
            diet_fixes.append((row["name"], diet_label, primary))

        occ = set()
        if course in COURSE_OCCASION:
            occ.add(COURSE_OCCASION[course])
        for tag in [t.strip().lower() for t in row["tags_raw"].split(",") if t.strip()]:
            if tag not in TAG_MAP:
                raise ValueError(f"unknown tag {tag!r} in {row['name']}")
            occ.add(TAG_MAP[tag])
        if course in ("Main", "Side") and time_min <= 30:
            occ.add("Quick weekday")
        if "Quick weekday" in occ and time_min > QUICK_LIMIT_MIN:
            occ.discard("Quick weekday")
            tag_drops.append((row["name"], time_min))

        recipes.append({
            "id": f"r{len(recipes) + 1:03d}",
            "name": row["name"].strip(),
            "cuisine": cuisine, "course": course, "diet": primary, "diets": diets,
            "occasions": [o for o in OCCASIONS if o in occ],
            "time_min": time_min, "difficulty": difficulty,
            "method": derive_method(time_min, len(steps)),
            "servings": servings,
            "ingredients": [{
                "item": ln["item"], "note": ln["note"], "qty": ln["qty"], "qty_max": ln["qty_max"],
                "unit": ln["unit"], "canonical": ln["canonical"],
                "staple": bool(ln["canonical"]) and all(table[c]["staple"] for c in ln["canonical"]),
            } for ln in lines],
            "core": core,
            "steps": steps,
            "nutrition": nutrition(lines, table, servings),
        })

    used = {c for r in recipes for ing in r["ingredients"] for c in ing["canonical"]}
    data = {
        "meta": {
            "name": "Culinary Compass curated recipes",
            "version": "1.0.0",
            "recipes": len(recipes),
            "note": "Written for this project. Nutrition is an estimate from the labelled ingredient table.",
            "staples": sorted(i["name"] for i in ingredients if i["staple"]),
            "occasions": OCCASIONS,
            "diets": ["Vegetarian", "Vegan", "Non-vegetarian", "Eggetarian", "Jain"],
            "methods": ["simple", "medium", "elaborate"],
            "cuisines": sorted({r["cuisine"] for r in recipes}),
        },
        "ingredients": [{
            "name": i["name"], "aliases": i["aliases"], "category": i["category"],
            "animal": i["animal"], "jain_avoid": i["jain_avoid"], "staple": i["staple"],
            "allergens": i["allergens"], "used": i["name"] in used,
            "per100g": {"kcal": i["kcal"], "protein": i["protein"], "carbs": i["carbs"], "fat": i["fat"]},
        } for i in ingredients],
        "substitutions": load_substitutions(set(table)),
        "recipes": recipes,
    }
    with open(OUT_JSON, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))

    report = {
        "raw_rows": int(len(raw)), "recipes": len(recipes), "duplicates_dropped": dupes,
        "label_changes": Counter(f"{f}: {a!r} -> {b}" for f, a, b in label_log).most_common(),
        "diet_label_corrected": diet_fixes, "quick_weekday_dropped": tag_drops,
        "ingredient_lines": sum(match_kinds.values()), "match_kinds": dict(match_kinds),
        "fuzzy_matches": fuzzy, "unknown_ingredients": unknown,
    }
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    with open(REPORT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2, ensure_ascii=False)
    if verbose:
        print(f"recipes: {len(recipes)}  (raw rows {len(raw)}, duplicates {len(dupes)})")
        print(f"ingredient lines: {report['ingredient_lines']}  kinds: {dict(match_kinds)}")
        print(f"unknown: {len(unknown)}  fuzzy: {len(fuzzy)}  diet labels corrected: {len(diet_fixes)}")
    return data


if __name__ == "__main__":
    build()
