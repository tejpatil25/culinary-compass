"""Python and JS recommenders must return the same top 5, with scores within 1e-6,
on all 10 evaluation pantries. Runs app/tests/parity_runner.js with Node."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import recommender as R  # noqa: E402

TOL = 1e-6


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is not installed")
def test_python_and_js_agree_on_all_test_pantries():
    pantries = json.loads((ROOT / "python" / "evaluation" / "pantries.json").read_text())
    proc = subprocess.run(["node", str(ROOT / "app" / "tests" / "parity_runner.js")],
                          capture_output=True, text=True, check=True)
    js = json.loads(proc.stdout)
    idx = R.RecipeIndex(R.load_data())
    report = []
    for p in pantries:
        kw = {k: v for k, v in p.items() if k not in ("id", "name")}
        py = R.recommend(idx, **kw)
        j = js[p["id"]]
        assert py["status"] == j["status"], p["id"]
        assert [r["id"] for r in py["results"]] == [r["id"] for r in j["results"]], p["id"]
        for a, b in zip(py["results"], j["results"]):
            for f in ("score", "sim", "cov", "occ"):
                assert abs(a[f] - b[f]) <= TOL, (p["id"], a["id"], f)
            assert a["matched"] == b["matched"] and a["missing"] == b["missing"]
        diff = max((abs(a["score"] - b["score"]) for a, b in zip(py["results"], j["results"])), default=0)
        report.append({"pantry": p["id"], "status": py["status"], "top5": [r["id"] for r in py["results"]],
                       "max_score_diff": diff})
    out = ROOT / "python" / "evaluation" / "parity_results.json"
    out.write_text(json.dumps(report, indent=2))
