# Evaluation results

| Pantry | Status | Relevant in catalogue | precision@5 | best possible | coverage@5 | Top match |
|---|---|---|---|---|---|---|
| Quick vegetarian dinner | ok | 4 | 0.60 | 0.80 | 1.00 | Paneer Capsicum Tawa Fry |
| Vegan pantry | ok | 12 | 0.60 | 1.00 | 1.00 | Tofu Bhurji |
| Very short pantry (just eggs) | ok | 0 | n/a | n/a | 1.00 | Egg Bhurji |
| No-match pantry | no_match | 0 | n/a | n/a | n/a | Ayran |
| Pantry with typos | ok | 24 | 1.00 | 1.00 | 1.00 | Paneer Bhurji with Capsicum |
| Non-veg party | ok | 5 | 0.60 | 1.00 | 1.00 | Chicken Tikka |
| Smoothie shelf | ok | 13 | 0.80 | 1.00 | 1.00 | Peanut Butter Banana Smoothie |
| Leftover rice night (leftover-first on) | ok | 7 | 0.60 | 1.00 | 1.00 | Egg Fried Rice |
| Jain evening snack | ok | 1 | 0.20 | 0.20 | 0.80 | Paneer Pakora |
| Festive sweets, nut allergy | ok | 5 | 1.00 | 1.00 | 1.00 | Coconut Barfi |

| Configuration | mean precision@5 | change | mean coverage@5 | change | mean ILS@5 |
|---|---|---|---|---|---|
| TF-IDF only | 0.550 |  | 0.978 |  | 0.360 |
| + occasion bonus | 0.625 | +0.075 | 0.978 | +0.000 | 0.348 |
| + coverage (full) | 0.675 | +0.050 | 0.978 | +0.000 | 0.348 |

- Mean precision@5 (full model): **0.675**
- Mean coverage@5: **0.978**
- Catalogue coverage (distinct recipes in all top-5 lists): 0.081
- Diet-violation rate: **0.000** (stress test over 50 pantry x diet queries: 0.000)
- MMR: ILS@5 0.387 without, 0.348 with (precision@5 without MMR 0.650)

| MMR lambda | mean precision@5 | mean ILS@5 |
|---|---|---|
| 1.00 (no MMR) | 0.650 | 0.387 |
| 0.90 | 0.650 | 0.369 |
| 0.75 (shipped) | 0.675 | 0.348 |
| 0.60 | 0.625 | 0.284 |
| 0.50 | 0.475 | 0.187 |

- Median latency: Python 0.86 ms, browser 0.14 ms
