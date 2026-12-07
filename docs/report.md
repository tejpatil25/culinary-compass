# Culinary Compass: an offline, ingredient-first recipe recommender

**Final-year project report**
Tejal Patil and Divya Kulkarni
B.Tech, Artificial Intelligence and Data Science, Jawaharlal Nehru Engineering College, MGM University

---

## Abstract

Deciding what to cook after a long working day is a small but daily problem. Ingredients go to waste, takeaway is ordered, and the same few dishes are repeated. Culinary Compass starts from the ingredients a person already has and recommends five recipes they can cook tonight, together with what is missing.

We wrote a dataset of 529 recipes across seven cuisines (75 of them drinks and smoothies) as plain-text recipe cards. A Python pipeline cleans them with regular expressions and a 224-ingredient synonym and nutrition table. Recommendation is content-based:
- diet, time, method and allergen exclusions act as hard filters;
- recipes are scored by TF-IDF cosine similarity between pantry and recipe, plus ingredient coverage and an occasion bonus;
- the top 25 are re-ranked with Maximal Marginal Relevance (MMR) for variety.

The same algorithm runs in Python for evaluation and as a JavaScript port inside the web application, which also works offline from a single HTML file. A parity test shows the two return identical top-5 lists on ten test pantries. On the website, users can take or pick several photos of their fridge, and Google Gemini reads the ingredients through a small serverless function that keeps the API key on the server, so users never need a key of their own.

On those pantries the full model reaches a mean precision@5 of 0.675 (against 0.550 for TF-IDF alone), a pantry coverage@5 of 0.978 and a diet-violation rate of 0. Median recommendation latency in the browser is under 0.2 ms. The interface matches the approved project presentation and meets WCAG AA contrast. It passes 203 automated browser checks at three screen widths.

---

## 1. Introduction

Most recipe apps are built around browsing: you pick a dish, then find out what you need. For a tired person standing in front of a half-empty fridge, that order is backwards, and in India, where people spend about 13.2 hours a week cooking [9], the question comes up every day. The question is not "what do I want to cook?" but "what can I cook with this?".

Culinary Compass turns the question around. The user types or photographs what they have, chooses a diet, an occasion, a time limit and a cooking method, and gets five recipes ranked by how well they fit. Each comes with a match percentage, an explanation of that number, the ingredients still missing, substitutes for them, a shopping list, and a step-by-step cook mode.

The project follows the concept approved in our presentation (*Culinary Compass: Transforming Your Cooking Experience*). Its typical user is a working person who comes home late with a few ingredients, for example bell peppers, cottage cheese, spinach and yogurt, and wants a quick dinner.

## 2. Problem statement

How to recommend practical recipes from a small, arbitrary set of ingredients, while:
- **mismatched ingredients**: tolerating spelling mistakes, regional names (capsicum, curd, haldi) and missing staples;
- **lack of inspiration**: suggesting varied dishes, not five versions of the same one;
- **beginner friendliness**: giving clear steps, timers and simple methods;
- **lack of time**: honouring a hard time limit;
- **picky eaters and diets**: never showing a dish that breaks the user's diet or allergies;

and doing all of this privately and quickly on an ordinary phone or laptop, even offline.

## 3. Existing apps

| App or approach | What it does well | Gap for our user |
|---|---|---|
| Ingredient-first search sites (for example Supercook, MyFridgeFood) | Search recipes by the ingredients you tick | Large catalogues aimed at Western pantries; little ranking explanation; weak support for Indian diets such as Jain or Eggetarian |
| Large recipe platforms (Tasty, Cookpad, Allrecipes) | Huge catalogues, video, community | Built for browsing, not "use what I have"; need an internet connection |
| Personalised recommenders (Yummly was a well-known example) | Preference-based suggestions and guided cooking | Yummly closed in December 2024 [10]; such services need accounts and servers |
| General AI assistants (ChatGPT, Gemini) | Flexible, conversational | Can't guarantee diet safety or repeatable answers; need internet and an account |

Culinary Compass takes the strengths of ingredient-first search, adds transparent ranking, strict diet handling, variety and cook-mode guidance, and ranks recipes on the device. AI is used only to read photos and for optional tips, never to decide what is safe to eat. This comparison is drawn from public descriptions of these services and is not an exhaustive survey.

## 4. Methodology

### 4.1 Data

We wrote 529 recipes for this project, without copying them from websites:

| Cuisine | Recipes |
|---|---|
| Indian | 240 |
| Continental | 88 |
| Fusion | 54 |
| Chinese | 41 |
| Mediterranean | 40 |
| Mexican | 34 |
| Thai | 32 |

Each recipe has a name, cuisine, course, diet, occasion tags, total time, difficulty, ingredients with quantities, steps and servings. Recipes were deliberately written the way people type: diet as `veg`, `VEG` or `non veg`; time as `1 hr 10 min`; units as `200g`, `½ cup`, `pinch of`; regional names. Three supporting tables were also written:
- `ingredient_table.csv`: 224 canonical ingredients with synonyms, category, animal source, Jain flag, pantry-basic flag, allergen tags, per-100 g energy and macronutrients, and gram weights per unit and per cup;
- `substitutions.csv`: 130 swap rules;
- the recipe cards themselves, in eleven files.

### 4.2 Cleaning (`clean_data.py`)

1. **Parse** the cards into a raw table (529 rows).
2. **Standardise labels.** Map 54 raw spellings onto 7 cuisines, 9 courses and 4 diet labels (`Indo-Chinese` → Chinese, `Middle Eastern` → Mediterranean).
3. **Convert time** to minutes with regular expressions for hours and minutes.
4. **Parse ingredient lines** with a regex for quantity (whole numbers, decimals, fractions, mixed numbers, unicode fractions), optional range (`2-3`), unit (21 units written 52 ways, such as `tbsp`, `tablespoons`, `gm`), item and note. Trailing phrases ("to taste", "for frying") are moved to the note.
5. **Canonicalise items** with the shared normaliser (section 4.3). Compounds such as `ginger garlic paste` become two ingredients. `a or b` lines try every alternative exactly before allowing any typo correction.
6. **Derive fields:**
   - *Diets* come from the ingredient flags, not the author's label. Vegan means no animal product; Vegetarian allows dairy and honey; Eggetarian also allows egg; Jain means vegetarian without honey, onion, garlic, roots or mushrooms. This corrected 12 labels.
   - *Occasions* come from the course (Beverage → Smoothies and drinks, Dessert → Festive), the tags, and time. A "weekday" tag on anything over 40 minutes is dropped, which affected 23 recipes.
   - *Method* is simple (≤ 25 min and ≤ 5 steps), elaborate (≥ 60 min or ≥ 7 steps) or medium.
   - *Step timers* are read from the step text.
   - *Nutrition per serving* is quantity converted to grams × per-100 g values ÷ servings, and is marked as an estimate.

Result: 4,701 ingredient lines, 0 unknown ingredients, 0 fuzzy guesses. The output is `data/recipes.json`.

### 4.3 Ingredient normalisation

The same function cleans recipe data and user input, in this order:
1. Lower-case the text and strip accents.
2. Look up an exact name or synonym.
3. Try plural rules (`-ies`, `-oes`, `-es`, `-s`).
4. Remove leading descriptor words (`large`, `red`, `chopped`…) and trailing form words (`slices`, `fillets`…).
5. As a last step, use optimal string alignment distance (Levenshtein with adjacent transpositions [3][4]). The limit is 1 edit for words of 4–8 letters and 2 for longer ones; words of 3 letters or fewer get no fuzzy match. Ties go to the same first letter, then the smaller length difference, then alphabetical order.

### 4.4 Recommendation

For pantry *P* and recipe *r* with core ingredients *C(r)* (pantry basics excluded):

- **Hard filters**: diet ∈ allowed diets of *r*; time ≤ limit; method equal to the one chosen; no ingredient in the exclusion set. Group words such as `nuts`, `dairy` and `gluten` expand through allergen tags.
- **Similarity**: sim(r) = cos(t(P), t(r)), where *t* is TF-IDF with smooth idf `ln((1+N)/(1+df)) + 1` and L2-normalised rows [1][5]. Leftover-first mode gives use-soon items weight 2 in t(P).
- **Coverage**: cov(r) = |C(r) ∩ P| / |C(r)|.
- **Occasion**: occ(r) = 1 if the chosen occasion is among r's occasions.
- **Score**: 0.55·sim + 0.30·cov + 0.15·occ. The weights are renormalised when no occasion is chosen.
- **MMR re-ranking** [2] of the top 25: repeatedly choose argmax of λ·score − (1−λ)·max cos(r, chosen), with λ = 0.75.
- **Fallback**: if no filtered recipe shares an ingredient with the pantry, relax time or method (whichever yields more candidates), never diet or exclusions, and report the exact change. If that also fails, show the five recipes with the fewest core ingredients that still respect diet and exclusions.

This is a content-based recommender [6], a common approach in food recommendation [7]. The deck planned collaborative filtering too, but that needs many users' histories, which an offline app without accounts doesn't have. Smart suggestions in the cookbook use a content-based user profile instead: the mean TF-IDF vector of saved recipes, plus a small bonus for cuisines the user saves often.

### 4.5 Evaluation design

Ten pantries cover:
- a quick vegetarian dinner;
- vegan, Jain and nut-allergy users;
- a one-item pantry and a no-match pantry;
- a pantry with five typos;
- a party menu, a smoothie shelf and a leftover-first night.

A rule-based oracle defines relevance, as stated in section 6. The metrics are:
- **precision@5** per pantry and on average;
- **coverage@5**, the share of recognised pantry items used by at least one of the top 5;
- **diet-violation rate**, re-checked from ingredient flags;
- **intra-list similarity**, for variety;
- **median latency**.

The ablation adds one term at a time.

## 5. Implementation

### 5.1 Python

- `recommender.py`: normaliser, TF-IDF index (NumPy), scoring, MMR, fallback.
- `clean_data.py`, `eda.py` and `evaluation/evaluate.py`.
- Three executed notebooks: cleaning, EDA and evaluation.
- Libraries: pandas, NumPy, Matplotlib and seaborn; scikit-learn is used only to verify the TF-IDF.

### 5.2 Web application

`app/index.html` is one self-contained file of about 1.3 MB. It opens by double-click and works offline. `app/build.py` inlines the CSS, thirteen small JavaScript modules, two fonts as base64, an SVG sprite of eight hand-drawn illustrations, and `recipes.json` byte-for-byte, with its SHA-256 recorded in the page. The same build writes the website folder `site/` (section 5.3).

- **Recommender.** `recommender.js` is a line-by-line port of the Python module, including the half-up rounding used to break ties, so both produce the same order.
- **Routing.** A hash router serves the screens: Find, Results, Recipe, Cook mode, Cookbook, Shopping list, Settings and About.
- **Storage.** State lives in `localStorage`, with an in-memory fallback when storage is blocked.
- **Network.** A Content-Security-Policy blocks every connection except the page's own site. No API key is ever stored in the page or the browser.

**Design.** Colours and fonts were extracted from the approved deck:
- **Colours:** cream `#F6EFEB`, peach `#FEE0C4`, red `#CB2127`, saffron `#F8A41C`, brown `#51271D`, plus olive `#788A3C` sampled from the leaf illustrations.
- **Fonts:** Averia Serif Libre for headings, Baloo 2 for body text.

Where a deck colour fails WCAG AA for small text, a darker shade of the same hue is used: orange `#A65300`, olive `#55662A`. Saffron appears only as a fill behind brown text, at 6.2:1. Decoration is flat colour, thin brown lines, peach shapes and illustrations with a subtle pencil-wobble SVG filter.

**Interaction.**
- The intro compass needle swings to the logo.
- "Find recipes" spins a compass whose needle settles on the top-match card.
- Ingredient chips come with autocomplete and correction notices.
- Match rings count up from 0.
- Cards flip to show what's missing, the substitutes and the score sum.
- Cook mode is a full-screen dialog with large text, keyboard and tap control, step timers with a sound, and a screen wake lock.
- Every empty and error state has an illustration and one action.

**Accessibility.**
- Labelled inputs and an ARIA 1.2 combobox.
- Visible focus rings and a skip link.
- Inert hidden card faces.
- Live-region announcements.
- Reduced-motion support.
- Touch targets of at least 44 px.
- Light and dark themes, each checked against WCAG 2.1 AA contrast [8].

### 5.3 Website and photo scan

The website is the `site/` folder plus one serverless function, `/api/ai`, ready for Vercel (`vercel.json`, `api/ai.js`) or Netlify (`netlify.toml`, `netlify/functions/ai.js`). Both call the same code in `server/ai-core.js`, which a local server (`server/dev-server.js`) also uses.

- **Adding photos.** A **+** button at the end of the ingredient bar opens a menu with two options. *Camera* opens an in-app camera (through the browser's `getUserMedia` API, after the browser asks for permission) where the user can take several photos, remove any, and press *Done*. *Gallery* opens the device's photo picker with multiple selection. Browsers without in-page camera access open the phone's own camera app instead.
- **Photos in the bar.** Each photo appears in the ingredient bar as a small chip with its thumbnail. It shows a spinner while it is read, then how many ingredients it found, or a retry button if it failed. Two photos are read at a time, and up to 8 can be in the bar. Removing a photo also removes ingredients that only that photo showed, while typed ingredients stay. If the user presses *Find recipes* while photos are still being read, the search waits for them. Photos stay in the page's memory and are never saved.
- **The key stays on the server.** The Gemini API key is set once by the host as the environment variable `GEMINI_API_KEY`. Visitors never see or enter a key.
- **Fixed tasks only.** The function accepts three tasks: read the ingredients in a photo, suggest swaps for missing items, and simplify a recipe's steps. The prompts are written on the server, so it cannot be used as a general Gemini relay. For photos it asks Gemini [11] for a JSON list of ingredient names.
- **Busy models.** When a Gemini model is overloaded, slow or rate-limited, the function moves on to the next of four models within about 26 seconds, and the app retries a failed photo once on its own. On the live site a photo of fruit was read in about 7 seconds (orange, lime, lemon, kiwi, banana and red cabbage).
- **Checks.** Requests from other websites are refused, each visitor is limited to 60 requests per 10 minutes, photos must be JPEG, PNG or WebP under about 3 MB, and Gemini calls time out after 20 s. Errors become plain messages in the app.
- **Smaller uploads.** The browser shrinks each photo to at most 1280 px before sending it.
- **Same cleaning.** Names from each photo go through the normaliser, so "tomatoes" becomes tomato and "paner" becomes paneer. Ingredients seen in several photos are added once, and names our recipes don't use are listed on the photo's tooltip rather than added.
- **Installable and offline.** A web manifest, icons and a service worker let the site be added to a phone's home screen and keep working offline after the first visit. Opened from disk, the app explains that photo scan needs the website version.

### 5.4 Testing

- **Python**: 10 pytest tests on the recommender.
- **JavaScript**: the same 10 cases under `node --test`.
- **Parity**: a test across the 10 pantries.
- **Endpoint**: 16 `node --test` tests for the photo scan function, with Gemini replaced by a fake, including busy, hanging and retired models.
- **Live check**: on the deployed site (culinary-compass-website-seven.vercel.app), a fruit photo added through Gallery was read by Gemini and gave five recipe results.
- **Browser**: a Playwright suite of 203 checks, run offline at 360, 768 and 1280 px, through `python -m http.server`, and on the website build with a fake Gemini server and Chrome's test camera.

See `TEST_REPORT.md`.

## 6. Results

### 6.1 Per-pantry results (full model)

| Pantry | Status | Relevant in catalogue | precision@5 | best possible | coverage@5 |
|---|---|---|---|---|---|
| Quick vegetarian dinner | ok | 4 | 0.60 | 0.80 | 1.00 |
| Vegan pantry | ok | 12 | 0.60 | 1.00 | 1.00 |
| Just eggs | ok | 0 | n/a | n/a | 1.00 |
| No-match | no_match | 0 | n/a | n/a | n/a |
| Typos | ok | 24 | 1.00 | 1.00 | 1.00 |
| Non-veg party | ok | 5 | 0.60 | 1.00 | 1.00 |
| Smoothie shelf | ok | 13 | 0.80 | 1.00 | 1.00 |
| Leftover rice | ok | 7 | 0.60 | 1.00 | 1.00 |
| Jain snack | ok | 1 | 0.20 | 0.20 | 0.80 |
| Festive, nut allergy | ok | 5 | 1.00 | 1.00 | 1.00 |

**Mean precision@5 = 0.675** over the 8 pantries the oracle can judge. The oracle finds no relevant recipe for the egg-only pantry, because every egg dish needs more than three other ingredients, so we report it as n/a rather than change the rule after seeing results.

**Coverage@5 = 0.978.** All five typos were corrected (tomatoe, onoin, paner, capsicm, corriander). The no-match pantry correctly returned status `no_match` with five diet-safe fallbacks and a suggestion.

### 6.2 Ablation

| Configuration | mean precision@5 | change | mean coverage@5 | change |
|---|---|---|---|---|
| TF-IDF alone | 0.550 | | 0.978 | |
| + occasion bonus | 0.625 | +0.075 | 0.978 | 0.000 |
| + coverage (full) | 0.675 | +0.050 | 0.978 | 0.000 |

The occasion bonus brings in recipes that suit the moment (breakfast, party) without reducing how many pantry items get used. Coverage then prefers recipes the user can almost fully cook, which matches what a tired cook wants.

### 6.3 Diversity, safety and speed

| MMR λ | precision@5 | intra-list similarity |
|---|---|---|
| 1.00 (no MMR) | 0.650 | 0.387 |
| 0.90 | 0.650 | 0.369 |
| **0.75 (shipped)** | **0.675** | **0.348** |
| 0.60 | 0.625 | 0.284 |
| 0.50 | 0.475 | 0.187 |

On these pantries MMR made the lists more varied and slightly more precise, because the extra variety brought in more recipes the oracle counts as relevant. Lower λ values buy more variety at a clear cost in precision. λ = 0.75 was fixed before the evaluation and was not tuned on its own test set.

- **Diet violations: 0** in the 10 main queries and in a stress test of 50 (every diet on every pantry).
- **Median latency:** under 0.2 ms per query in Chromium (0.13 to 0.19 ms across runs; 95th percentile under 4 ms, worst for the no-match pantry, where every word goes through typo search) and under 1 ms in Python. Catalogue coverage is 0.081, meaning 43 distinct recipes appear across the 50 result slots.

Figures: `docs/figures/eval_ablation.png`, `docs/figures/eval_precision_per_pantry.png`, plus the EDA charts.

## 7. Limitations

- **The relevance oracle is a rule, not people.** It shares ideas with the scorer (pantry use, few extras), so precision@5 shows design intent being met rather than user satisfaction. Its 3-extra-ingredient rule also cannot judge a one-item pantry.
- **Small, hand-written dataset.** 529 recipes cover common Indian and international dishes, with some regional dishes, but not full regional depth. Some pantries (Jain snacks) have only one or two truly relevant recipes.
- **Nutrition is an estimate** from average per-100 g values and typical unit weights. Brands, oil absorption and portions change the real numbers. It is not medical advice.
- **Pantry basics are assumed.** Salt, oil, sugar, water and everyday masalas are never counted as missing, which may not hold in every kitchen.
- **Jain rules are simplified** to no onion, garlic, roots, mushrooms or honey. Practices vary.
- **The method label counts passive time.** Overnight oats is "elaborate" because of its 8-hour soak.
- **No accounts or sync.** Data stays in one browser by design. The deck's sign-up step and React Native, Node and MongoDB stack were replaced by a web app with one serverless function (see `DESIGN_DECISIONS.md`).
- **Photo scan depends on Gemini and the host's key.** It was tested against a fake Gemini server and checked once on the live site with a real photo. Photo recognition can miss or misname items, so the chips stay editable. The per-visitor rate limit lives in each running copy of the function, so it is a soft limit. Browser tests ran in Chromium only.
- **Occasion is a soft bonus, not a filter**, so a strong pantry match from another occasion can still appear.

## 8. Conclusion

Culinary Compass shows that a small, transparent content-based recommender can answer "what can I cook tonight?" well:
- TF-IDF captures which ingredients matter;
- coverage and occasion terms add measurable precision;
- MMR adds variety at a known cost;
- hard, ingredient-derived diet filtering gave zero violations.

Ranking on the device keeps it private and fast (sub-millisecond), and one small serverless function adds photo scan without asking users for an API key. Python twins with parity tests keep the data-science work and the product in step. The clearest next steps are a user study to replace the oracle, and collaborative signals once real usage exists.

## 9. References

1. G. Salton and C. Buckley, "Term-weighting approaches in automatic text retrieval," *Information Processing & Management*, vol. 24, no. 5, pp. 513–523, 1988.
2. J. Carbonell and J. Goldstein, "The use of MMR, diversity-based reranking for reordering documents and producing summaries," in *Proc. ACM SIGIR*, 1998, pp. 335–336.
3. V. I. Levenshtein, "Binary codes capable of correcting deletions, insertions, and reversals," *Soviet Physics Doklady*, vol. 10, no. 8, pp. 707–710, 1966.
4. F. J. Damerau, "A technique for computer detection and correction of spelling errors," *Communications of the ACM*, vol. 7, no. 3, pp. 171–176, 1964.
5. F. Pedregosa et al., "Scikit-learn: Machine learning in Python," *Journal of Machine Learning Research*, vol. 12, pp. 2825–2830, 2011.
6. P. Lops, M. de Gemmis and G. Semeraro, "Content-based recommender systems: State of the art and trends," in *Recommender Systems Handbook*, F. Ricci et al., Eds. Springer, 2011, pp. 73–105.
7. C. Trattner and D. Elsweiler, "Food recommender systems: Important contributions, challenges and future research directions," arXiv:1711.02760, 2017.
8. W3C, *Web Content Accessibility Guidelines (WCAG) 2.1*, W3C Recommendation, 2018.
9. Business Standard, "Indians spend the greatest number of hours on cooking," 2015. https://www.business-standard.com/article/management/indians-spend-the-greatest-numberof-hours-on-cooking-115060700666_1.html (source of the 13.2 hours a week figure in our presentation).
10. Plan to Eat, "Yummly is closing," December 2024. https://plantoeat.com/blog/2024/12/yummly-is-closing-discover-the-best-meal-planning-alternative
11. Google, "Gemini API documentation: models," https://ai.google.dev/gemini-api/docs/models
