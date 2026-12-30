#!/bin/bash
# RetailFlow: run Hadoop on both built-in datasets and save the results for Vercel.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
# retail_sales runs last, so results.txt and reports/ match the lab dataset.
for NAME in festival_sales retail_sales; do
    echo "== $NAME"
    "$ROOT/run_hadoop.sh" "$ROOT/$NAME.csv"
    OUT="$ROOT/frontend/published/$NAME"
    mkdir -p "$OUT/dashboard_data" "$OUT/reports"
    cp "$ROOT"/dashboard_data/*.json "$OUT/dashboard_data/"
    cp "$ROOT"/reports/*.csv "$OUT/reports/"
done
echo "Saved to frontend/published. Commit and push to update the website."
