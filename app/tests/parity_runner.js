// Runs the JS recommender on the shared test pantries and prints JSON for test_parity.py.
// Usage: node app/tests/parity_runner.js [pantries.json] [recipes.json]
"use strict";
const fs = require("fs");
const path = require("path");
const R = require("../src/recommender.js");

const root = path.resolve(__dirname, "..", "..");
const pantriesPath = process.argv[2] || path.join(root, "python", "evaluation", "pantries.json");
const dataPath = process.argv[3] || path.join(root, "data", "recipes.json");

const index = new R.RecipeIndex(JSON.parse(fs.readFileSync(dataPath, "utf8")));
const pantries = JSON.parse(fs.readFileSync(pantriesPath, "utf8"));
const out = {};
for (const p of pantries) out[p.id] = R.recommend(index, p);
process.stdout.write(JSON.stringify(out));
