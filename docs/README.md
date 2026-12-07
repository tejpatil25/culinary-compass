# Culinary Compass

**Live site: [culinary-compass-website-seven.vercel.app](https://culinary-compass-website-seven.vercel.app)**

**What's in your fridge tonight?** Culinary Compass suggests the five best recipes you can cook from the ingredients you already have. Type them in, or tap **+** in the ingredient bar to take photos of your fridge or pick them from your gallery. It respects your diet, your time and your allergies, shows each recipe's match % and what's missing, and walks you through cooking it one step at a time.

It is a web app backed by a Python data-science pipeline. Both share one recommender: the browser runs a JavaScript port of `recommender.py`, and a parity test checks they return identical results.

![Results for a quick vegetarian dinner](screenshots/1280-03-results.png)

**Example.** Someone gets home late with bell peppers, cottage cheese, spinach and yogurt and wants a quick dinner. They pick *Vegetarian*, *Quick weekday*, *30 min* and *Simple*, and get Paneer Capsicum Tawa Fry (77% match, only lemon missing), Palak Raita, Spinach Paneer Wrap, Capsicum Raita and Quick Palak Paneer.

---

## Contents

1. [Run it](#run-it)
2. [Put it online](#put-it-online)
3. [Features](#features)
4. [Architecture](#architecture)
5. [How the recommender works](#how-the-recommender-works)
6. [Data](#data)
7. [Evaluation results](#evaluation-results)
8. [Tests](#tests)
9. [Screenshots](#screenshots)
10. [Project structure](#project-structure)
11. [Future scope](#future-scope)
12. [Viva questions](#viva-questions)

---

## Run it

**On your own computer, with no setup:** double-click `app/index.html`. It opens in any modern browser and works offline. Fonts, illustrations, data and code are all inside that one file. Everything works except photo scan and the kitchen helper, which need the website version below.

**The website version on your computer** (Node.js 18+, nothing to install), with photo scan:

```bash
cd CulinaryCompass
# macOS/Linux
GEMINI_API_KEY=your-key node server/dev-server.js
# Windows PowerShell
$env:GEMINI_API_KEY="your-key"; node server/dev-server.js
# then open http://localhost:8080
```

Get a key from [Google AI Studio](https://aistudio.google.com/app/apikey). Without a key the local site still works; photo scan just says it isn't available.

**Python pipeline, tests and notebooks** (Python 3.10+; Node.js 18+ for the JS, parity and endpoint tests):

```bash
cd CulinaryCompass
python -m venv .venv
# Windows: .venv\Scripts\activate      macOS/Linux: source .venv/bin/activate
pip install -r python/requirements.txt

python python/clean_data.py                 # raw recipe cards -> data/recipes.json
python app/build.py                         # rebuild app/index.html and site/ from app/src + recipes.json
python python/eda.py                        # EDA charts -> docs/figures/
python python/evaluation/evaluate.py        # metrics -> python/evaluation/results.md

python -m pytest python/tests -q            # 10 recommender tests + the Python/JS parity test
node --test app/tests/recommender.test.js   # the same 10 cases in JavaScript
node --test server/tests/ai-core.test.js    # 16 tests for the photo scan endpoint
python -m playwright install chromium       # once, for the browser tests
python app/tests/e2e_playwright.py          # headless browser checks + screenshots

jupyter notebook python/notebooks           # 01 cleaning, 02 EDA, 03 evaluation
```

You only need to rebuild if you change the data or the code. `app/index.html` and `site/` are already built.

---

## Put it online

The site is live at **https://culinary-compass-website-seven.vercel.app** (Vercel, Hobby plan), with `GEMINI_API_KEY` set in the project's environment variables.

The `site/` folder is the finished website. Photo scan runs through one small serverless function (`/api/ai`) that holds the Gemini key, so **visitors never need a key**: they open the site, tap **+** in the ingredient bar, choose *Camera* or *Gallery*, and the ingredients in their photos appear as chips. The key is set once, by whoever hosts the site, as an environment variable. It is never in the code or in the page.

### Updating the live site

The live project was created by uploading files directly, without Git. To publish a change:

```bash
python app/build.py                # rebuild app/index.html and site/
python app/make_vercel_drop.py     # dist/vercel/: site files at the top level, endpoint bundled into api/ai.js
npx vercel login                   # once, in the browser
npx vercel deploy dist/vercel --prod   # choose the existing project "culinary-compass-website"
```

The environment variable stays in the project, so it doesn't need setting again. Connecting a Git repository in the project's settings also works; then every push publishes.

### Vercel from a Git repository

1. Put the `CulinaryCompass` folder in a GitHub repository, on its own or inside a projects repository.
2. On [vercel.com](https://vercel.com), choose **Add New → Project** and import the repository.
   - If `CulinaryCompass` is a subfolder, set **Root Directory** to it.
   - Leave the framework as **Other** and the build command empty. `vercel.json` already points Vercel at `site/` and at the function in `api/`.
3. Before or after the first deploy, open **Settings → Environment Variables** and add `GEMINI_API_KEY` with your key from Google AI Studio. Then redeploy (Deployments → ⋯ → Redeploy) so the function picks it up.
4. Check it: open `https://<your-site>.vercel.app/api/ai`. It should show `{"ready":true}`. Then open the site on your phone, tap **+**, choose *Camera*, allow camera access and take a photo of your fridge.

### Netlify

1. Import the repository on [netlify.com](https://app.netlify.com) (**Add new site → Import an existing project**). If `CulinaryCompass` is a subfolder, set **Base directory** to it. `netlify.toml` sets the publish folder (`site`) and the functions folder.
2. Add `GEMINI_API_KEY` under **Site configuration → Environment variables**, then trigger a new deploy.
3. Check `https://<your-site>.netlify.app/api/ai` shows `{"ready":true}`.

Use the Git import (or the Netlify CLI) so the function is deployed with the site. Dragging only the `site/` folder onto Netlify publishes the pages without the function, so photo scan would be unavailable.

### Good to know

- **Static hosts** such as GitHub Pages can serve `site/` too. Everything works except photo scan and the kitchen helper, which show a short note instead.
- **When Gemini is busy:** popular Gemini models sometimes answer "high demand". The function then moves straight on to the next model (`gemini-flash-latest`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-3.8-flash`), gives each one at most 9 seconds, skips models that are retired or renamed, and asks for a quick answer with little "thinking". If a photo still fails, the app retries it once on its own before showing a retry button. Google's exact reason is written to the project's **Logs** in Vercel and returned in the response's `detail` field.
- **Optional settings:** `GEMINI_MODEL` (tried first; default `gemini-flash-latest`) and `ALLOWED_ORIGINS` (a comma-separated list of extra domains allowed to call `/api/ai`, if you serve the page from a different domain than the function).
- **Protecting the key:** the function only accepts three fixed tasks (scan a photo, suggest swaps, simplify steps) with prompts written on the server. It refuses other websites, limits each visitor to 60 requests per 10 minutes and rejects oversized photos. For a busy public site, also set a usage limit for the key in Google AI Studio.
- **Camera access:** browsers only allow the camera on secure (`https://`) sites, which Vercel and Netlify provide automatically, and on `localhost`. The site's `Permissions-Policy` header allows the camera for the site itself only.
- **Installable:** the website includes a web manifest and a service worker, so it can be added to a phone's home screen and keeps working offline after the first visit.

---

## Features

| # | Feature | Where |
|---|---|---|
| 1 | Type ingredients as chips, with autocomplete from the dataset and typo correction (`tomatoe` → tomato), or tap **+** in the bar for **Camera** (take one or more photos in the app, after the browser asks for permission) or **Gallery** (pick several photos at once). Up to 8 photos show in the bar, each read by Google Gemini through the site's own endpoint, so no key is needed. The names go through the same typo and synonym cleaning, and removing a photo removes the ingredients only it showed | Find |
| 2 | Occasion: Quick weekday, Breakfast, Smoothies and drinks, Party, Festive, Healthy, Evening snacks | Find |
| 3 | Diet: Vegetarian, Vegan, Non-vegetarian, Eggetarian, Jain. **Hard filter**, checked against ingredient flags | Find |
| 4 | Time slider, 10 to 120 min. **Hard filter** | Find |
| 5 | Method (simple, medium, elaborate), derived for every recipe from its steps and time | Find |
| 6 | "Never use" list for dislikes and allergies, including group words: `nuts`, `dairy`, `gluten`, `eggs`, `seafood`. **Hard filter** | Find |
| 7 | TF-IDF + cosine + occasion bonus + coverage, MMR re-ranking, top 5 with matched and missing ingredients. If nothing matches, it shows the closest 5 and suggests relaxing one filter | Results |
| 8 | Score explanation on every card: similarity, coverage and occasion parts, with the full sum on the card back | Results |
| 9 | Recipe detail: quantities, steps, time, difficulty, serving scaler (1, 2 or 4 people), nutrition per serving marked **estimate** | Recipe |
| 10 | Cookbook with notes, JSON export and import, stored in the browser | Cookbook |
| 11 | Shopping list that combines missing items across recipes by aisle, with Copy and Share | List |
| 12 | Leftover-first mode: tap the leaf on an ingredient to make it count double | Find |
| 13 | Cook mode: full screen, large text, one step at a time; tap, arrows or Space to advance, T for the step timer, Esc to leave | Recipe |
| 14 | Kitchen helper: Gemini suggestions for swapping missing items and a simpler version of the steps, with clear messages when offline or busy | Recipe |
| 15 | Offline swap table of 130 rules (curd for yogurt, paneer for tofu, capsicum is bell pepper…) | Recipe, card backs |
| 16 | Smart suggestions from your cookbook (content-based, on device) | Find, Cookbook |
| 17 | Light and dark themes, settings, about page, clear-all-data, installable on phones | Settings, About |

**Interaction details.** The + button turns into × while its menu is open, and each photo in the bar shows a spinner while it is read, then how many ingredients it found. The intro needle swings to the logo. "Find recipes" spins a compass that settles pointing at the top match. Match rings count up from 0. Cards flip to show what's missing. Empty and error states are illustrated, each with one next action. UI transitions take 280 ms or less.

**Accessibility.** WCAG AA contrast in both themes, visible focus rings, labelled inputs, an ARIA combobox for autocomplete, full keyboard use, reduced-motion support, touch targets of at least 44 px, and screen-reader announcements for corrections and results.

**Design.** Colours and fonts were extracted from the approved deck (`Culinary_Compass.pptx`): cream `#F6EFEB`, peach `#FEE0C4`, red `#CB2127`, saffron `#F8A41C`, brown `#51271D`, olive `#788A3C`, with Averia Serif Libre headings and Baloo 2 body text, bundled in the page. The kitchen illustrations (frying pan with egg, chef hat, rolling pin, red-handled knives, olive sprig, wooden spoon and spatula, spice shaker, chillies) are inline SVG drawn for this project.

---

## Architecture

![Architecture](figures/architecture.svg)

```mermaid
flowchart LR
  raw["data/raw/<br/>recipe cards, ingredient table, swaps"] --> clean["python/clean_data.py"]
  clean --> json[("data/recipes.json")]
  json --> rec["python/recommender.py"]
  rec --> evalx["evaluation + pytest + notebooks"]
  json --> build["app/build.py"]
  build --> html["app/index.html (offline file)"]
  build --> site["site/ (website + service worker)"]
  rec <-. "parity test" .-> html
  site -- "photo, recipe" --> fn["/api/ai function<br/>key in env variable"]
  fn --> gem["Google Gemini API"]
```

- **One data file.** `data/recipes.json` holds the recipes, the ingredient table and the swap rules. Python reads it from disk. `app/build.py` embeds the same bytes in the page (a browser can't `fetch()` local files when a page is opened by double-click), and the SHA-256 of the file is stamped in the page.
- **One algorithm, two languages.** `app/src/recommender.js` mirrors `python/recommender.py` line by line, including the tie-breaking and rounding. `test_parity.py` runs both on the 10 test pantries.
- **Recommendations run in the browser.** Pantry, cookbook, list and settings live in `localStorage`, with an in-memory fallback if storage is blocked. The only server code is the `/api/ai` function, which forwards a photo or a recipe to Gemini with the host's key. A Content-Security-Policy limits the page's network access to its own site.

---

## How the recommender works

1. **Normalise the input.** Text is lower-cased and accents are stripped. Then it tries an exact name or synonym (`capsicum` → bell pepper, `cottage cheese` → paneer, `curd` → yogurt), then a plural or a version with descriptor words removed (`red capsicum`), then typo correction with optimal-string-alignment distance (1 edit for words up to 8 letters, 2 for longer ones).
2. **Hard filters.** Diet, maximum time, method and the never-use list. Group words expand through the ingredient table's allergen tags.
3. **Score** the recipes that pass and share at least one ingredient with the pantry:

   ```
   match = 0.55 × cosine(TF-IDF(pantry), TF-IDF(recipe)) + 0.30 × coverage + 0.15 × occasion
   ```

   - TF-IDF uses smooth idf, `ln((1+N)/(1+df)) + 1`, and L2-normalised rows. A test checks it equals scikit-learn's `TfidfVectorizer`.
   - Pantry basics (salt, oil, water, sugar, everyday masalas) are left out of the vectors and never counted as missing.
   - Coverage is the share of the recipe's core ingredients you have.
   - With no occasion chosen, the weights are renormalised over similarity and coverage.
   - In leftover-first mode, use-soon items get weight 2 in the pantry vector.
4. **MMR re-rank** the top 25 with λ = 0.75, using recipe-to-recipe TF-IDF cosine as the redundancy measure. This keeps the top 5 from being near-duplicates.
5. **If nothing matches**, it tries relaxing time or method, never diet or exclusions, and says exactly what changed ("Allow up to 60 min"). If the pantry is unknown altogether, it shows the five easiest recipes that still respect diet and exclusions, with a suggestion.

---

## Data

529 recipes, written for this project rather than copied, as plain-text recipe cards in `data/raw/`:

| | |
|---|---|
| Cuisines | Indian 240, Continental 88, Fusion 54, Chinese 41, Mediterranean 40, Mexican 34, Thai 32 |
| Diet (strictest) | Vegetarian 218, Vegan 216, Non-vegetarian 70, Eggetarian 25; 137 are Jain-friendly |
| Drinks and smoothies | 75 |
| Median | 25 min, 6 core ingredients, 4 steps, about 290 kcal per serving |

**Cleaning** (`python/clean_data.py`, notebook 01):
- Standardises 54 raw label spellings (`veg`, `VEG`, `non veg`, `Indo-Chinese`, `Middle Eastern`…).
- Converts `1 hr 10 min` to minutes.
- Parses 4,701 ingredient lines with regex into quantity, range, unit, item and note.
- Merges synonyms, splits compounds such as `ginger garlic paste`, and resolves `a or b` lines without typo guesses.
- Derives diets from ingredient flags, which corrected 12 wrongly labelled recipes.
- Maps courses and tags to occasions, derives the method, extracts step timers and estimates nutrition per serving from a 224-row per-100 g ingredient table.

The result: 0 unknown ingredients.

![Most common ingredients](figures/eda_top_ingredients.png)
![Cuisine and diet](figures/eda_cuisine_diet.png)
![Cooking time](figures/eda_time.png)

---

## Evaluation results

Ten test pantries (`python/evaluation/pantries.json`), including a quick vegetarian dinner, a vegan pantry, a one-item pantry, a no-match pantry and a pantry with typos.

**Relevance oracle.** A recipe counts as relevant if it passes the hard filters, uses at least min(2, pantry size) pantry items, needs at most 3 extra non-basic ingredients, and suits the chosen occasion. Pantries where the oracle finds nothing relevant in the whole catalogue are reported as n/a.

| Pantry | Status | Relevant in catalogue | precision@5 | best possible | coverage@5 | Top match |
|---|---|---|---|---|---|---|
| Quick vegetarian dinner | ok | 4 | 0.60 | 0.80 | 1.00 | Paneer Capsicum Tawa Fry |
| Vegan pantry | ok | 12 | 0.60 | 1.00 | 1.00 | Tofu Bhurji |
| Very short pantry (just eggs) | ok | 0 | n/a | n/a | 1.00 | Egg Bhurji |
| No-match pantry | no_match | 0 | n/a | n/a | n/a | Ayran (fallback) |
| Pantry with typos | ok | 24 | 1.00 | 1.00 | 1.00 | Paneer Bhurji with Capsicum |
| Non-veg party | ok | 5 | 0.60 | 1.00 | 1.00 | Chicken Tikka |
| Smoothie shelf | ok | 13 | 0.80 | 1.00 | 1.00 | Peanut Butter Banana Smoothie |
| Leftover rice night (leftover-first on) | ok | 7 | 0.60 | 1.00 | 1.00 | Egg Fried Rice |
| Jain evening snack | ok | 1 | 0.20 | 0.20 | 0.80 | Paneer Pakora |
| Festive sweets, nut allergy | ok | 5 | 1.00 | 1.00 | 1.00 | Coconut Barfi |

| Metric (full model) | Value |
|---|---|
| Mean precision@5 (8 judged pantries) | **0.675** |
| Mean coverage@5 (pantry items used by the top 5) | **0.978** |
| Diet-violation rate | **0.000**; also 0 in a stress test of 50 pantry × diet queries |
| Catalogue coverage across all 10 lists | 0.081 (43 distinct recipes in 50 slots) |
| Median latency | **under 0.2 ms in the browser** (Chromium; 0.13 to 0.19 ms across runs, 95th percentile under 4 ms), under 1 ms in Python |

**Ablation** (MMR on in all three):

| Configuration | mean precision@5 | change | mean coverage@5 | change |
|---|---|---|---|---|
| TF-IDF alone | 0.550 | | 0.978 | |
| + occasion bonus | 0.625 | **+0.075** | 0.978 | +0.000 |
| + coverage (full model) | 0.675 | **+0.050** | 0.978 | +0.000 |

![Ablation](figures/eval_ablation.png)

**MMR trade-off.** MMR lowers intra-list similarity from 0.387 to 0.348, so the five results are more varied, and on these pantries precision@5 also rose slightly (0.650 → 0.675). Pushing λ lower costs precision: at λ = 0.5 it falls to 0.475. λ = 0.75 was fixed before evaluation and was not tuned on these 10 pantries. The full sweep is in `python/evaluation/results.md`.

**Read these numbers with care.** The oracle is a rule, not people, and it shares ideas with the scoring (pantry use, few extras). These results show the system does what it was designed to do on varied cases; they don't measure real user satisfaction. See *Limitations* in [report.md](report.md).

---

## Tests

| Suite | Command | Result |
|---|---|---|
| Python recommender | `python -m pytest python/tests -q` | 10 passed |
| Python ↔ JS parity (10 pantries, scores within 1e-6) | runs inside pytest | passed; max score difference 0.0 |
| JavaScript recommender, same 10 cases | `node --test app/tests/recommender.test.js` | 10 passed |
| Photo scan endpoint | `node --test server/tests/ai-core.test.js` | 16 passed |
| Headless browser (Playwright, Chromium) | `python app/tests/e2e_playwright.py` | 203/203 checks |

The browser run opens `app/index.html` from disk with the network turned off, at 360, 768 and 1280 px. It checks:
- every screen, plus no console errors, no unhandled rejections and no requests;
- no horizontal overflow, 44 px targets, focus rings, labels and reduced motion;
- cookbook export and import, the About page layout and credits, that Settings has no key field, and the + menu by keyboard;
- the website build served by `server/dev-server.js` with a fake Gemini and Chrome's test camera: the + menu, taking several photos in the camera, picking several from the gallery, retrying a failed photo, removing photos, the 8-photo limit, a blocked camera, the kitchen helper, the key staying on the server, the service worker, offline reloads and the 404 page;
- the same app served through `python -m http.server`.

Details are in [TEST_REPORT.md](../TEST_REPORT.md).

---

## Screenshots

| | 360 px | 768 px | 1280 px |
|---|---|---|---|
| Find | ![](screenshots/360-01-find.png) | ![](screenshots/768-01-find.png) | ![](screenshots/1280-01-find.png) |
| Results | ![](screenshots/360-03-results.png) | ![](screenshots/768-03-results.png) | ![](screenshots/1280-03-results.png) |
| Card back | ![](screenshots/360-04-card-back.png) | ![](screenshots/768-04-card-back.png) | ![](screenshots/1280-04-card-back.png) |
| Recipe | ![](screenshots/360-05-recipe.png) | ![](screenshots/768-05-recipe.png) | ![](screenshots/1280-05-recipe.png) |
| Cook mode | ![](screenshots/360-06-cook-mode.png) | ![](screenshots/768-06-cook-mode.png) | ![](screenshots/1280-06-cook-mode.png) |
| Dark theme | ![](screenshots/360-10-results-dark.png) | ![](screenshots/768-10-results-dark.png) | ![](screenshots/1280-10-results-dark.png) |
| About | ![](screenshots/360-11-about.png) | ![](screenshots/768-11-about.png) | ![](screenshots/1280-11-about.png) |
| No match | ![](screenshots/360-12-no-match.png) | ![](screenshots/768-12-no-match.png) | ![](screenshots/1280-12-no-match.png) |

**Photo scan on the website** (the camera shows Chrome's test pattern in automated runs):

| + menu | Camera | Photos in the bar |
|---|---|---|
| ![](screenshots/360-16-website-add-menu.png) | ![](screenshots/360-17-website-camera.png) | ![](screenshots/360-18-website-photo-chips.png) |

![](screenshots/1280-15-website-photo-scan.png)

More in [`screenshots/`](screenshots/): intro, autocomplete, cookbook, shopping list, settings and empty states.

---

## Project structure

```
CulinaryCompass/
  site/                     the website, ready to upload (built by app/build.py)
  api/ai.js                 Vercel function for /api/ai
  netlify/functions/ai.js   Netlify function for /api/ai
  server/
    ai-core.js              shared endpoint code: fixed Gemini tasks, checks, rate limit
    dev-server.js           local preview of the website with the endpoint
    tests/                  ai-core.test.js
  vercel.json  netlify.toml hosting settings
  app/
    index.html              built, self-contained offline app (double-click)
    build.py                inlines src + fonts + illustrations + data; writes index.html and site/
    make_vercel_drop.py     writes dist/vercel/, the live site's upload folder
    src/                    recommender.js, UI modules, styles.css, index.template.html
    assets/fonts/           Averia Serif Libre + Baloo 2 (woff2, SIL OFL)
    assets/icons/           app icon (SVG and PNG sizes)
    assets/illustrations/   8 hand-drawn SVGs
    tests/                  recommender.test.js, parity_runner.js, e2e_playwright.py
  python/
    recommender.py          core logic (normaliser, TF-IDF index, scoring, MMR, relaxation)
    clean_data.py           raw cards -> recipes.json
    eda.py                  EDA charts
    notebooks/              01_data_cleaning, 02_eda, 03_recommender_evaluation (executed)
    tests/                  test_recommender.py (10), test_parity.py
    evaluation/             pantries.json, evaluate.py, results.md/json, e2e and parity results
    requirements.txt
  data/
    raw/                    recipe cards, ingredient_table.csv, substitutions.csv, raw table
    recipes.json            the single cleaned dataset
  docs/
    README.md  report.md  viva-questions.md
    screenshots/            42 screenshots from the Playwright run
    figures/                architecture diagram, EDA and evaluation charts
  DESIGN_DECISIONS.md
  TEST_REPORT.md
```

---

## Future scope

- **A user study** with 15 to 20 people cooking from their own fridges, to replace the rule-based relevance oracle with real judgements.
- **Collaborative filtering** once there are real users, blended with the content-based score. The deck planned this.
- **The React Native app from the deck**, with accounts and sync. The recommender module already runs in any JavaScript runtime.
- **Hindi and Marathi** ingredient names and UI, plus voice control in cook mode.
- **Nutrition goals** (for example, protein per day) as an extra soft score, using measured rather than estimated values.
- **A larger dataset** with photos, and grocery-app links on the shopping list.

---

## Viva questions

Seven likely questions with short answers are in [viva-questions.md](viva-questions.md).

*Credits: Tejal Patil and Divya Kulkarni, B.Tech Artificial Intelligence and Data Science. Fonts under the SIL Open Font License (licences in `app/assets/fonts/` and `site/licenses/`).*
