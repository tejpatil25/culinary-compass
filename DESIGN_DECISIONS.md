# Design decisions

Each entry records a decision taken while building Culinary Compass and the reason for it.

## Look and feel

1. **The deck's colours and fonts were extracted and used, not the fallback system.** The deck was attached as a PDF export. Text spans and shape fills were read with PyMuPDF, and the illustrations were sampled for the leaf green.

   | Role | Colour | Source in the deck |
   |---|---|---|
   | Background | `#F6EFEB` cream | page background |
   | Shapes | `#FEE0C4` peach | background shapes |
   | Headings, buttons | `#CB2127` red | heading text |
   | Highlight | `#F8A41C` saffron | "Compass" in the title |
   | Text | `#51271D` brown | body text |
   | Accent | `#E44C40` coral | bold highlights |
   | Secondary headings | `#CC6600` orange | "HOW TO USE" |
   | Success, match | `#788A3C` olive | sampled from leaf illustrations |

   The fonts embedded in the deck are **Averia Serif Libre** (headings) and **Baloo 2** (body). Both are SIL OFL fonts, so they are bundled instead of Fraunces and Nunito. Arial also appears in the deck, but only on two slides, so it was not adopted.
2. **Accessible shades of deck colours.** Measured contrast on cream: orange 3.4:1, olive 3.4:1, coral 3.4:1, saffron 1.8:1. Those pass only for large text, so:
   - deck orange is used for headings of 24 px or more, and `#A65300` (4.8:1) for small secondary text;
   - olive marks the match ring and large numbers, and `#55662A` (5.6:1) is used for small success text;
   - saffron is only a fill, with brown text on it (6.2:1);
   - deck red passes as is (4.9:1); input borders use `#9B7464` (3.6:1, above the 3:1 needed for UI boundaries).

   The dark theme was designed separately: dark brown `#1E1310`, lighter red `#FF7A6E` (7.2:1), and all text at least 9:1.
3. **Illustrations were drawn for this project as SVG** in the deck palette: frying pan with egg, chef hat, rolling pin, cleaver and chef's knife with red handles, olive sprig, wooden spoon and spatula, spice shaker and chillies. An SVG turbulence filter gives a slight pencil wobble. There are no stock photos and no emoji. Corner illustrations hide on narrow screens so they never cover text.
4. **Animation timing.** All UI transitions (hover, card flip, ring fill, card entry, theme) take 280 ms or less. Two moments are deliberate animations, not transitions: the intro needle (1.1 s) and the "find" compass spin (0.9 s), because both were planned as signature touches. Both are skipped under reduced motion. The intro can be skipped with a click or key and turned off in Settings.

## Architecture

5. **A web app instead of the deck's React Native, Node, MongoDB and Firebase stack.** The app had to open by double-click and work offline, so recommendations run in the browser and there is no database or account system. The deck's "create an account" step was dropped; all data stays in the browser. The only server code is one small function for photo scan (decision 28). The recommender is a standalone JS module, so a React Native app can reuse it later.
6. **Data is inlined into `index.html`.** Browsers block `fetch()` of local files when a page is opened from disk. `app/build.py` embeds `data/recipes.json` byte-for-byte and records its SHA-256 in a `<meta>` tag, so "one file feeds Python and JS" still holds exactly. Fonts are base64 `@font-face`, and illustrations are an inline SVG sprite.
7. **Sources live in `app/src/` and are built into `app/index.html` and `site/`.** This keeps the modules small and readable while shipping one file. Folders beyond the planned layout:
   - `app/src/` (sources), `app/assets/icons/` (app icon) and `app/tests/` (JS tests, parity runner, Playwright suite);
   - `site/` (the built website), `server/`, `api/` and `netlify/` (the photo scan function), with `vercel.json` and `netlify.toml`;
   - `docs/figures/` (charts and architecture diagram);
   - `python/requirements.txt`;
   - a short root `README.md` pointing to `docs/README.md`, so the repository front page isn't empty.
8. **Content-Security-Policy** `default-src 'none'` with `connect-src 'self'`. The page can talk only to its own site (the photo scan function), never directly to Google or anyone else. This makes the network rule browser-enforced rather than a promise. The build script also fails if any outside URL appears in the output.
9. **Storage that never throws.** Every `localStorage` call is wrapped, with an in-memory fallback, because some browsers block storage for `file://` pages or in private mode.

## Data

10. **529 recipes**, well over the planned 300, so every cuisine has at least 32 recipes, Indian regional dishes are well covered, and there are 75 drinks (40 were planned).
11. **Raw data is written as messy recipe cards.** Mixed-case labels, several time formats, `200g` and `½ cup`, regional names. The cleaning step then does real work, and the notebook can show before and after.
12. **Diet comes from ingredients, not labels.** Each ingredient carries an animal source and a Jain flag. A recipe's allowed diets are computed from them, which corrected 12 hand-typed labels. Definitions:
    - **Vegan:** no animal products.
    - **Vegetarian:** dairy and honey allowed, no egg.
    - **Eggetarian:** vegetarian plus egg.
    - **Jain:** vegetarian without honey, onion, garlic, roots, mushrooms or sauces that usually contain them (ketchup, salsa, Schezwan sauce, curry paste, vegetable stock, hummus).
    - **Non-vegetarian:** accepts everything.

    Products with plausible hidden dairy (chocolate, biscuits) are treated as dairy, to be safe.
13. **Pantry basics are assumed**: salt, oil (all kinds), water, ice, sugar, black pepper, turmeric, red chilli powder, cumin, coriander powder, garam masala and mustard seeds. They are left out of TF-IDF and never listed as missing. Otherwise every Indian recipe would "miss" five spices.
14. **Method is derived only from time and steps**, as planned: simple is 25 min or less with at most 5 steps; elaborate is 60 min or more, or at least 7 steps; everything else is medium. Time includes passive time such as soaking or chilling (noted as a limitation).
15. **Occasions** come from course (Breakfast, Beverage → Smoothies and drinks, Snack and Starter → Evening snacks, Dessert → Festive, Soup and Salad → Healthy), plus tags, plus a rule that quick mains are those of 30 min or less. A "weekday" tag on anything over 40 min is removed.
16. **Nutrition** is computed from a labelled per-100 g table and gram weights per unit and per cup. Quantities given as "to taste" count as 0 g, except oil and ghee, which count 15 g. It is shown per serving with an "estimate" badge.

## Recommender

17. **Hand-written TF-IDF identical to scikit-learn's defaults** (smooth idf, L2 rows). Using sklearn directly would make an exact JS port harder; a test proves the two are equal to 1e-12.
18. **Weights 0.55 similarity, 0.30 coverage, 0.15 occasion.** Similarity leads because it carries the most information. Coverage matters to a tired cook. Occasion is a nudge, not a gate. The weights were set before evaluation and are renormalised when no occasion is chosen, so 100% stays reachable.
19. **Occasion is a soft bonus, not a hard filter.** The requirements list diet, time and exclusions as hard filters and describe an "occasion bonus". Making occasion hard would empty many short pantries.
20. **Method is a hard filter when chosen** ("Any" by default), because a user who asks for "simple" means it. If it empties the results, the app offers to relax it.
21. **Relaxation never touches diet or exclusions.** Only time or method can be relaxed: whichever yields more matches, with time first on a tie. The app says exactly what changed and offers a one-tap button to apply it.
22. **MMR with λ = 0.75 over a pool of 25.** Chosen before evaluation. The λ sweep in the results is reported but not used to retune, to avoid overfitting 10 pantries.
23. **Ties are broken identically in Python and JS.** Scores are rounded half-up to 10 decimals, then compared, then ordered by recipe id. This is what makes exact parity possible.
24. **Typo correction uses optimal string alignment distance** (transposition costs 1). The limit is 1 edit for words of 4–8 letters and 2 for longer ones; words of 3 letters or fewer are not corrected. Looser limits were tried first and produced wrong guesses ("sumac" → sugar, "chives" → cloves).
25. **Leftover-first gives "use soon" items weight 2.0** in the pantry vector. Recipes using them rank higher without overriding diet or time.
26. **Exclusion group words** (`nuts`, `dairy`, `gluten`, `eggs`, `seafood`, `soy`, `sesame`, `peanuts`, `meat`) expand through allergen tags in the ingredient table. Single words block only that ingredient.
27. **Smart suggestions are separate from the main ranking.** They use a cookbook profile (mean TF-IDF of saved recipes, plus a 0.15 cuisine-share bonus) shown on Find and Cookbook. Mixing them into the main score would make evaluation and parity depend on each user's history.

## Photo scan, Gemini and hosting

28. **The Gemini key lives on the server, not with each user.** The site owner sets it once as the environment variable `GEMINI_API_KEY` on Vercel or Netlify. The browser sends the photo to the site's own `/api/ai` function, which adds the key in the `x-goog-api-key` header and calls Gemini. Visitors never see, enter or store a key, and the key is never in the code or the page. Asking every visitor for their own key would stop most people from using photo scan at all.
29. **The function is not an open relay.** It accepts three fixed tasks (scan a photo, suggest swaps, simplify steps) and writes the prompts itself, so a visitor can send only a photo or recipe fields. It refuses requests whose `Origin` is another website, limits each visitor to 60 requests per 10 minutes (a scan can hold up to 8 photos, one request each), accepts only JPEG, PNG or WebP under about 3 MB, and gives up on Gemini after 20 s.
30. **Photo results are structured, then cleaned.** The scan asks Gemini for JSON that must be a list of strings, so the answer never needs guessing. The server lower-cases the names, drops anything that isn't a word and keeps at most 20. The app then runs them through the same normaliser as typed input ("tomatoes" → tomato, "paner" → paneer) and adds them as chips the user can remove.
31. **Photos are shrunk in the browser** to at most 1280 px as JPEG before upload. Ingredients stay readable, uploads are faster on mobile data, and requests stay far below the hosts' request size limits.
32. **Several Gemini models, tried in turn.** The first try is the alias `gemini-flash-latest` (or `GEMINI_MODEL` if set), then `gemini-3.6-flash`, `gemini-3.5-flash-lite` and `gemini-3.8-flash`. On the live site the most popular model answered "503 high demand" at busy times, and waiting on it only led to timeouts. So a busy, slow (over 9 s) or rate-limited model hands over to the next one at once, a retired or renamed model is skipped, and requests ask for a quick answer with little "thinking", which listing ingredients doesn't need. Settings a model rejects are dropped and the request repeated, so a model change at Google can't break the site. Google's reason for any failure is logged and returned as `detail`, without the key.
33. **Clear messages instead of failures.** The app explains when photo scan isn't set up on a copy of the site, when the user is offline, when Gemini is busy, when a photo can't be read, and, on the double-click copy, that photo scan needs the website version. AI text is shown as plain text, never HTML, and labelled "Suggested by Google Gemini. Check it before you cook."
34. **One endpoint, three hosts.** `server/ai-core.js` holds all the logic. `api/ai.js` (Vercel), `netlify/functions/ai.js` (Netlify) and `server/dev-server.js` (local preview) are thin adapters, so the code tested locally is the code that runs online.
35. **The website is installable and works offline.** `site/` adds a web manifest, icons, a service worker (fresh page when online, cached copy when offline), a 404 page and `robots.txt`. The double-click file stays exactly as before, because service workers don't run from `file://`.
36. **Photos are added from a + button inside the ingredient bar**, with a two-item menu: *Camera* and *Gallery*. Keeping it in the bar puts photos and typed ingredients in one place, and the menu follows the ARIA menu-button pattern (arrow keys, Escape, focus returns to +).
37. **The camera runs inside the app** (`getUserMedia`) rather than handing off to the phone's camera app, so the user can take several photos in a row, see and remove them, and press *Done* once. The browser asks for permission the first time. If access is blocked, no camera exists or another app holds it, the screen says so and offers the gallery. Browsers without in-page camera access fall back to the phone's own camera app through a file input with `capture`.
38. **Each photo is a chip in the bar and is read separately**, two at a time. Per-photo results make it clear what each photo contributed, allow a retry of one failed photo without redoing the others, and let removing a photo also remove the ingredients only it showed. Up to 8 photos fit at once, which covers a fridge, shelves and a counter while keeping requests modest.
39. **Photos are never stored.** They live in the page's memory for the visit and are released when removed or when the list is cleared; only the ingredient names are kept, like typed ones.

## Evaluation

40. **Relevance oracle defined before tuning**: passes the hard filters, uses at least min(2, pantry size) pantry items, needs at most 3 extras, and suits the occasion. Pantries with no relevant recipe in the whole catalogue are n/a rather than 0, and the rule was not changed after seeing the egg-only pantry fail it.
41. **"coverage@5" means pantry coverage**: the share of the user's recognised items used by at least one of the top 5. This matches the product goal of using up the fridge. Catalogue coverage is also reported.
42. **Browser latency is timed in batches of 20 calls**, because `performance.now()` is rounded to 0.1 ms in ordinary pages.

## Accessibility

43. Visually hidden radio and checkbox inputs carry the real semantics, with focus rings drawn on their visible siblings.
44. Autocomplete follows the ARIA 1.2 combobox pattern (`aria-activedescendant`, arrow keys, Enter, Escape).
45. Flip cards set `inert` and `aria-hidden` on the hidden face.
46. Cook mode is a modal dialog with a focus trap and returns focus to where it was opened.
47. Page headings take focus on navigation, with no visible ring, so screen readers announce the new screen.
48. Touch targets are at least 44 px, including the remove and use-soon buttons inside each chip. Phones and tablets (900 px or less) use a bottom tab bar.
