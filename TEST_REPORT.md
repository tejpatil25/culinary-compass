# Test report

All tests below were run on the final build, and every check passes. The raw outputs are in `python/evaluation/`: `e2e_results.json`, `parity_results.json`, `results.json` and `cleaning_report.json`.

**Environment:** Linux · Python 3.13.18 · pytest 9.1.1 · Node.js v22.23.5 · Playwright 1.63.0 · Google Chrome for Testing 158.0.8127.88, headless

## Summary

| Suite | Command | Result |
|---|---|---|
| Data cleaning | `python python/clean_data.py` | 529 recipes, 4,701 ingredient lines, **0 unknown ingredients**, 0 fuzzy guesses, 12 diet labels corrected; output is byte-identical on re-run |
| Build | `python app/build.py` | `app/index.html` (1315 KB) and the `site/` folder (1315 KB page plus service worker, manifest, icons, 404 page and robots.txt); embedded data SHA-256 matches `data/recipes.json`; no outside URLs in the page |
| Python unit tests | `python -m pytest python/tests -q` | **10 passed** (plus the parity test below: 11 passed in total) |
| Parity, Python vs JS | `python/tests/test_parity.py` | **passed**: same status, same top 5 in the same order and same matched/missing lists on all 10 pantries; maximum score difference **0.0** (tolerance 1e-6) |
| JavaScript unit tests | `node --test app/tests/recommender.test.js` | **10 passed**, the same cases as pytest |
| Photo scan endpoint | `node --test server/tests/ai-core.test.js` | **16 passed** |
| Live site | culinary-compass-website-seven.vercel.app, fruit photo through Gallery | **read in about 7 s**: orange, lime, lemon, kiwi, banana, red cabbage; five recipes shown |
| Browser end-to-end | `python app/tests/e2e_playwright.py` | **203/203 checks passed**, 42 screenshots |
| Evaluation | `python python/evaluation/evaluate.py` | P@5 0.675, coverage@5 0.978, diet violations 0.000 |
| Notebooks | executed headlessly with nbclient | 3 notebooks, 0 error cells |
| Static checks | `pyflakes` on all Python; `node --check` on every JS file | no warnings |

## 1. Python tests (pytest)

| Test | What it proves |
|---|---|
| `test_normalizer_fixes_typos_and_merges_synonyms` | tomatoe, onoin, paner, capsicm and corriander are corrected; capsicum, curd, cottage cheese, Bell Peppers and red capsicum map to their canonical names; sumac, dragon fruit and kombucha stay unknown |
| `test_tfidf_matches_sklearn` | the hand-written TF-IDF equals scikit-learn `TfidfVectorizer` to 1e-12; rows have unit length |
| `test_diet_is_a_hard_filter` | 10 pantries × 5 diets: no recommended recipe breaks the diet (checked from ingredient flags) |
| `test_time_and_method_are_hard_filters` | every result respects the time limit and the chosen method |
| `test_exclusions_block_whole_allergen_groups` | "nuts" removes every nut recipe; "peanuts" also blocks peanut butter |
| `test_quick_vegetarian_dinner_gets_relevant_dishes_with_explained_scores` | bell peppers, cottage cheese, spinach and yogurt give 5 results, each using at least 2 of those items; score parts add up to the score |
| `test_mmr_reduces_near_duplicates` | intra-list similarity with MMR is never higher than without, and is lower for at least one pantry |
| `test_no_match_returns_closest_five_with_suggestion` | an unknown pantry gives status `no_match`, 5 diet-safe fallbacks and a suggestion |
| `test_relax_one_filter_when_time_is_too_tight` | a pantry that only fits slower recipes gives status `relaxed` on time, says "Allow up to …", and still respects diet |
| `test_leftover_first_boosts_expiring_ingredients` | marking cooked rice as "use soon" puts more cooked-rice recipes in the top 5 (at least 3) |

## 2. Parity (Python vs JavaScript)

| Pantry | Status | Top 5 (ids, identical in both) | Max score difference |
|---|---|---|---|
| Quick vegetarian dinner | ok | r002, r091, r296, r092, r003 | 0.0e+00 |
| Vegan pantry | ok | r036, r256, r011, r037, r450 | 0.0e+00 |
| Very short pantry (just eggs) | ok | r052, r500, r183, r483, r254 | 0.0e+00 |
| No-match pantry | no_match | r137, r343, r158, r091, r092 | 0.0e+00 |
| Pantry with typos | ok | r001, r092, r355, r002, r036 | 0.0e+00 |
| Non-veg party | ok | r045, r004, r250, r520, r518 | 0.0e+00 |
| Smoothie shelf | ok | r127, r128, r435, r317, r432 | 0.0e+00 |
| Leftover rice night (leftover-first on) | ok | r203, r500, r311, r202, r234 | 0.0e+00 |
| Jain evening snack | ok | r075, r034, r002, r365, r266 | 0.0e+00 |
| Festive sweets, nut allergy | ok | r107, r413, r410, r409, r100 | 0.0e+00 |

## 3. JavaScript tests (node:test)

The same 10 cases, with the TF-IDF test checking the smooth-idf formula and unit row norms directly instead of against scikit-learn: 10 passed, 0 failed.

## 4. Photo scan endpoint (node:test)

`server/ai-core.js` is the code behind `/api/ai` on Vercel, Netlify and the local server. Gemini is replaced by a fake `fetch` in these tests.

| Test | What it proves |
|---|---|
| GET reports whether the key is set | `GET /api/ai` answers `{"ready": true}` only when `GEMINI_API_KEY` is set, and never returns the key |
| no key gives a clear 503, never a crash | a site without the key answers `not_configured`, which the app turns into a polite message |
| photo scan sends the key as a header and returns clean names | the key goes in the `x-goog-api-key` header, never the URL; the answer is cleaned to lower-case names, deduplicated, at most 20 |
| model and API base can be changed with environment variables | `GEMINI_MODEL` and `GEMINI_API_BASE` are respected |
| bad images and unknown tasks are rejected before calling Gemini | wrong image types, broken base64, oversized photos and unknown tasks get a 400 or 413 and cost nothing |
| swaps and simplify build fixed prompts from recipe data | the prompts are written on the server; visitors can only send recipe fields, not their own prompt |
| requests from another website are refused | a different `Origin` gets a 403, so other sites cannot use the key |
| each visitor is rate limited | 60 requests in 10 minutes from one address are served; the 61st gets a 429 |
| Gemini errors and timeouts become friendly messages | Gemini's own 429 becomes "busy", other errors a 502, a timeout a 504 |
| Vercel and Netlify adapters pass requests through | `api/ai.js` and `netlify/functions/ai.js` hand requests to the same core and return its answer |
| a retired or renamed model falls back to the next one | a 404 "model not found" moves on to the next model in the list |
| an unsupported answer format is retried as plain text | if a model rejects the JSON answer format, the request is repeated without it and a plain list is parsed |
| an invalid key is reported clearly, without the key | Google's API_KEY_INVALID becomes a clear message, with Google's reason in `detail` and no key in the response |
| a busy or overloaded model hands over to the next one | 503 "high demand" and 429 answers move straight to the next model, with no waiting |
| a model that hangs is skipped in favour of the next one | a model that doesn't answer within its time limit is skipped and the next one answers |
| requests ask for a quick answer, and drop that setting if a model rejects it | requests ask for little "thinking"; a model that doesn't know the setting gets the request again without it, keeping the JSON format |

## 5. Browser end-to-end (Playwright, headless Chromium)

How it runs:
- `app/index.html` is opened from disk (`file://`) with the browser context **offline**.
- A listener records every console error or warning, page error and network request. Any `file:`, `data:` or `blob:` request is allowed; on the website run, requests to the site itself are allowed too. Nothing else is.
- The same flow runs at 360×780, 768×1024 and 1280×900.
- Extra runs cover empty states, keyboard use with reduced motion, latency, the app served through `python -m http.server`, and the website build (`site/`) served by `server/dev-server.js` with a fake Gemini on localhost. Chrome runs with its test camera and an auto-accepted permission prompt, so the in-app camera can be driven; a separate page replaces the camera with one that refuses permission.

**Per screen width**: 150/150 passed

| Check | 360 px | 768 px | 1280 px |
|---|---|---|---|
| intro removed after animation | pass | pass | pass |
| find: no horizontal overflow | pass | pass | pass |
| find: touch targets >= 44px | pass | pass | pass |
| offline copy explains photo scan needs the website | pass | pass | pass |
| + in the bar opens a Camera/Gallery menu from the keyboard | pass | pass | pass |
| offline copy disables the photo options and says why | pass | pass | pass |
| arrow keys move in the menu; Escape closes it and returns focus to + | pass | pass | pass |
| typo 'tomatoe' becomes chip 'tomato' | pass | pass | pass |
| correction is announced | pass | pass | pass |
| autocomplete offers capsicum -> bell pepper | pass | pass | pass |
| keyboard pick from autocomplete adds chip | pass | pass | pass |
| find with chips: no horizontal overflow | pass | pass | pass |
| find with chips: touch targets >= 44px | pass | pass | pass |
| use-soon toggle marks a chip | pass | pass | pass |
| five result cards | pass | pass | pass |
| match ring animated to a value | pass | pass | pass |
| results: no horizontal overflow | pass | pass | pass |
| results: touch targets >= 44px | pass | pass | pass |
| card flips to missing ingredients | pass | pass | pass |
| back face no longer inert after flip | pass | pass | pass |
| serving scaler changes quantities | pass | pass | pass |
| nutrition marked as estimate | pass | pass | pass |
| kitchen helper on the offline copy explains it needs the website | pass | pass | pass |
| recipe: no horizontal overflow | pass | pass | pass |
| recipe: touch targets >= 44px | pass | pass | pass |
| cook mode opens as a dialog | pass | pass | pass |
| arrow key advances step | pass | pass | pass |
| step timer counts down | pass | pass | pass |
| cook mode: no horizontal overflow | pass | pass | pass |
| cook mode: touch targets >= 44px | pass | pass | pass |
| Esc leaves cook mode | pass | pass | pass |
| cookbook export has the note | pass | pass | pass |
| cookbook empty after clearing storage | pass | pass | pass |
| cookbook import restores recipe and note | pass | pass | pass |
| cookbook: no horizontal overflow | pass | pass | pass |
| cookbook: touch targets >= 44px | pass | pass | pass |
| shopping list has items | pass | pass | pass |
| copy button copies the list | pass | pass | pass |
| list: no horizontal overflow | pass | pass | pass |
| list: touch targets >= 44px | pass | pass | pass |
| settings: no horizontal overflow | pass | pass | pass |
| settings: touch targets >= 44px | pass | pass | pass |
| settings have no API key field | pass | pass | pass |
| dark theme applies | pass | pass | pass |
| about: no horizontal overflow | pass | pass | pass |
| about: touch targets >= 44px | pass | pass | pass |
| About has only 'Why it exists' and 'Credits' | pass | pass | pass |
| About title and text are centred | pass | pass | pass |
| Credits list only the two names | pass | pass | pass |
| no-match shows notice and five fallbacks | pass | pass | pass |

**Website build with the photo scan endpoint**: 38/38 passed

- PASS · local server starts
- PASS · /api/ai reports ready
- PASS · web manifest and icons linked
- PASS · service worker is active
- PASS · + menu offers Camera and Gallery, with no key needed
- PASS · Camera asks for permission and shows the live preview
- PASS · page behind the camera is inert
- PASS · camera takes several photos
- PASS · a photo can be removed before using them
- PASS · camera closes, releases the page and returns focus to +
- PASS · camera photos appear in the ingredient bar while they are read
- PASS · photos become cleaned ingredient chips
- PASS · scan message names the corrected ingredients
- PASS · Gemini key used only on the server
- PASS · Gallery adds several photos at once
- PASS · repeated ingredients are not added twice
- PASS · removing a photo keeps ingredients other photos still show
- PASS · removing the last photo removes its ingredients, not typed ones
- PASS · at most 8 photos at a time, with a note
- PASS · a full bar says so instead of opening the camera
- PASS · Clear removes photos too
- PASS · Find recipes waits for photos still being read
- PASS · a blocked camera explains how to allow it and offers the gallery
- PASS · Escape closes the camera
- PASS · kitchen helper shows the answer
- PASS · a site without the key explains politely
- PASS · a photo that failed can be retried
- PASS · 1280 website with photos: no horizontal overflow
- PASS · 1280 website with photos: touch targets >= 44px
- PASS · 360 website + menu: no horizontal overflow
- PASS · 360 website + menu: touch targets >= 44px
- PASS · 360 website camera: no horizontal overflow
- PASS · 360 website camera: touch targets >= 44px
- PASS · 360 website with photos: no horizontal overflow
- PASS · 360 website with photos: touch targets >= 44px
- PASS · 360 website: three photo chips fit on one row
- PASS · unknown paths show the 404 page
- PASS · works offline after the first visit

**Other checks**: 15/15 passed

- PASS · intro: compass overlay shows on open
- PASS · empty cookbook is illustrated with one action
- PASS · empty shopping list is illustrated
- PASS · results without ingredients is illustrated
- PASS · unknown recipe is illustrated
- PASS · Find with empty pantry explains what to do
- PASS · reduced motion skips the intro
- PASS · first Tab reaches the skip link
- PASS · visible focus ring on the first 25 tab stops
- PASS · every input has a label
- PASS · reduced motion shows results immediately
- PASS · median browser latency under 50 ms
- PASS · http.server: app loads and returns five results
- PASS · no console errors, page errors or unhandled rejections
- PASS · no network requests outside the page's own site

**Latency** (`recommend()` in the page, 10 pantries × 15 batches of 20 calls): median **0.2 ms**, 95th percentile 2.94 ms. The slowest pantry is "No-match pantry" (3.015 ms), because each unknown word is checked against every ingredient name and synonym for typos. Python median: 0.86 ms. Across repeated runs the browser median ranged from 0.14 to 0.19 ms.

**Screenshots** (saved to `docs/screenshots/`): `360-01-find.png`, `360-03-results.png`, `360-04-card-back.png`, `360-05-recipe.png`, `360-06-cook-mode.png`, `360-07-cookbook.png`, `360-08-shopping-list.png`, `360-09-settings.png`, `360-10-results-dark.png`, `360-11-about.png`, `360-12-no-match.png`, `768-01-find.png`, `768-03-results.png`, `768-04-card-back.png`, `768-05-recipe.png`, `768-06-cook-mode.png`, `768-07-cookbook.png`, `768-08-shopping-list.png`, `768-09-settings.png`, `768-10-results-dark.png`, `768-11-about.png`, `768-12-no-match.png`, `1280-00-intro.png`, `1280-01-find.png`, `1280-02-autocomplete.png`, `1280-03-results.png`, `1280-04-card-back.png`, `1280-05-recipe.png`, `1280-06-cook-mode.png`, `1280-07-cookbook.png`, `1280-08-shopping-list.png`, `1280-09-settings.png`, `1280-10-results-dark.png`, `1280-11-about.png`, `1280-12-no-match.png`, `768-13-empty-cookbook.png`, `1280-14-website-add-menu.png`, `1280-16-website-camera.png`, `1280-15-website-photo-scan.png`, `360-16-website-add-menu.png`, `360-17-website-camera.png`, `360-18-website-photo-chips.png`. Phones and tablets are captured at screen size, because the bottom tab bar is fixed; desktop is full page.

## 6. Visual review: problems found in screenshots and fixed

The screenshots were reviewed after each run. These issues were found and fixed before the final run:

1. **Result cards stretched tall** with large empty areas, because the hidden back face set the card height. The back face is now absolutely positioned and scrolls if needed; the front sets the height.
2. **Card action buttons wrapped** onto two lines in the 3-column layout. Labels were shortened ("Flip"), with full aria-labels.
3. **Corner illustrations overlapped the page heading** (the frying pan over "What's…") and **peeked between cards** (chillies). They were moved further into the margins, hidden on narrow screens, and the chillies were removed from the background layer.
4. **At 768 px the nav icons collapsed to dots and the wordmark wrapped.** Icons are now fixed-size, the wordmark doesn't wrap, and screens up to 900 px use the bottom tab bar.
5. **Toasts covered cook-mode buttons and the "Clear all data" button.** Toasts now appear at the top of the screen.
6. **Recipe lines showed "to taste" twice** (quantity and note). It is now shown once.
7. **Programmatically focused headings showed a red focus box.** Headings that take focus only for screen readers no longer draw a ring; interactive elements keep theirs.
8. **No-match fallbacks were labelled "Top match"** with a 15% ring. They are now "Easy pick 1…5", under an illustrated notice with one action.
9. **"from 1 recipes"** is now pluralised correctly.
10. **The swap list showed stray nested bullets.** It was restyled as indented rows.
11. **Serving-size buttons were 42 px**, below the 44 px target, and so were the chip buttons in an earlier version. Both are now 44 px, checked with chips on screen after their scale-in animation.
12. **The cookbook import check was too lenient**: it cleared storage without reloading, so the import reported "0 new". The test now reloads, confirms the cookbook is empty, then expects "1 new" with the note restored.
13. **The photo-scan message repeated Gemini's raw words** ("tomatoes, onion and paner"). It now names the corrected ingredients ("tomato, onion and paneer").
14. **The second panel on Settings sat lower than the first**, because of a spacing rule meant for stacked panels. Panels in a grid now line up.
15. **An empty message line left a gap** above the photo note on the offline copy. Empty message lines now take no space.
16. **The camera's "Allow camera access" message stayed over the live picture**, with a stray "null" under it, because a CSS `display` rule overrode the `hidden` attribute. Hidden status messages are now really hidden, and empty action rows are not added.
17. **The camera's Done button wrapped onto two lines** on a 360 px phone. It is now text only and never wraps.
18. **Photo chips took a whole row each on phones.** Below 480 px a chip now shows its thumbnail with a count badge (the full text stays available to screen readers), so three fit per row.
19. **Every chip replayed its pop-in animation whenever one was added**, which looked busy when photos added several at once and briefly shrank buttons below 44 px. Only new chips animate now.

## 7. Evaluation (run on the final build)

| Metric | Value |
|---|---|
| Mean precision@5, full model (8 judged pantries) | 0.675 |
| Mean coverage@5 | 0.978 |
| Diet-violation rate | 0.000 (stress test, 50 queries: 0.000) |
| Ablation: TF-IDF → + occasion → + coverage | 0.550 → 0.625 → 0.675 |
| MMR effect on intra-list similarity | 0.387 → 0.348 (precision@5 0.650 → 0.675) |

Full per-pantry tables: `python/evaluation/results.md` and `docs/README.md`.

## 8. Known issues and what was not tested

- **Gemini is tested against a fake server in the automated suites.** The fake confirms the request shape, that the key stays on the server and goes in the `x-goog-api-key` header, that answers are cleaned into chips and shown as plain text, and the messages for a missing key, errors and timeouts. The live connection was checked by hand on the deployed site with a real photo. The first live tries failed because Google answered "503 high demand" for its most popular model and the retry on that same model timed out; the endpoint now moves on to other models instead.
- **The rate limit is kept in the function's memory.** On Vercel or Netlify each running copy of the function counts separately, so it is a soft limit. For a busy public site, also set a spending cap or quota for the key in Google AI Studio.
- **Static-only hosts cannot run the photo scan.** On GitHub Pages, or when `index.html` is opened from disk, the app works fully except photo scan and the kitchen helper, and says so in place of the button.
- **The camera was tested with Chrome's built-in test camera**, not a real phone camera. Switching between front and back cameras and Safari on iPhone were not automated. After deploying, open the site on a phone, tap +, choose Camera and take a photo to confirm.
- **Only Chromium was automated.** Firefox and Safari were not run. The app uses standard APIs (`inert`, CSS `color-mix()`), which current versions of both support; older browsers may show plain focus styles.
- **The Share button** uses the system share sheet where available and falls back to Copy. Only Copy is asserted, because headless Chromium has no share sheet.
- **The screen wake lock and timer beep in cook mode** are best-effort and fail silently where unsupported. They were not asserted.
- **The relevance oracle is rule-based** (see the report's limitations), so precision@5 measures design intent, not user satisfaction. The egg-only and no-match pantries are reported as n/a.
- **Nutrition values are estimates** from an average per-100 g table, and are labelled as such in the app.
