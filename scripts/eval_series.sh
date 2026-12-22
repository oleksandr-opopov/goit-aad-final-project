#!/usr/bin/env bash
# Серія прогонів evals.py у job eval-runner (NFR-02, Q-24). Потрібен працюючий стек і VPN вимкнено (Q-32).
#
# Для кожного прогону зберігає:
#   artifacts/eval_runs/<PREFIX>_run<i>.log           — stdout прогону
#   artifacts/eval_runs/<PREFIX>_results_run<i>.json  — результати (з томи fp-travel_eval-results)
# Помилки прогонів — у artifacts/eval_runs/<PREFIX>_errors.log.
#
# Використання:
#   scripts/eval_series.sh [N=25] [PREFIX=final]
# Вимога Q-24: тестова серія 5 прогонів; фінальна — не менше 25.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

N="${1:-25}"
PREFIX="${2:-final}"
CTX=kiri
PROJECT=fp-travel
OUT="$ROOT/artifacts/eval_runs"
mkdir -p "$OUT"

for i in $(seq 1 "$N"); do
  echo "run $i/$N $(date -u +%H:%M:%S)"
  if ! kiri compose -p "$PROJECT" --profile jobs run --rm --no-deps eval-runner \
        > "$OUT/${PREFIX}_run${i}.log" 2>&1; then
    echo "run $i: контейнер завершився з помилкою (див. ${PREFIX}_run${i}.log)" >> "$OUT/${PREFIX}_errors.log"
  fi
  docker --context "$CTX" run --rm -v "${PROJECT}_eval-results:/a" --entrypoint cat \
    fp-eval-runner:dev /a/eval_results.json > "$OUT/${PREFIX}_results_run${i}.json" 2>/dev/null \
    || echo "run $i: не вдалося зчитати eval_results.json" >> "$OUT/${PREFIX}_errors.log"
done

echo "done $(date -u +%H:%M:%S)"
