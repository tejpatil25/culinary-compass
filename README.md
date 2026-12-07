# Culinary Compass

What's in your fridge tonight? Type the ingredients you have, or tap + to take photos of your fridge or pick them from your gallery, and Culinary Compass suggests the five best recipes you can cook. Each comes with a match %, what's missing, swaps, a shopping list and a step-by-step cook mode. Behind it is a Python data-science pipeline: 529 hand-written recipes, TF-IDF + coverage + occasion scoring, MMR re-ranking, evaluation and tests.

**Live site:** [culinary-compass-website-seven.vercel.app](https://culinary-compass-website-seven.vercel.app). It works on phones and laptops, and photo scan needs no setup from visitors.

**Try it offline:** double-click [`app/index.html`](app/index.html), add a few ingredients and press "Find recipes". It works offline.

**Put it online:** upload this folder to Vercel or Netlify and set `GEMINI_API_KEY` once in the host's settings. Visitors can then scan photos with their camera or gallery without any key of their own. Step-by-step guide: [docs/README.md#put-it-online](docs/README.md#put-it-online).

Full documentation, results and screenshots: [docs/README.md](docs/README.md) · Report: [docs/report.md](docs/report.md) · Design decisions: [DESIGN_DECISIONS.md](DESIGN_DECISIONS.md) · Tests: [TEST_REPORT.md](TEST_REPORT.md)

![Five recipe suggestions for a quick vegetarian dinner](docs/screenshots/1280-03-results.png)
