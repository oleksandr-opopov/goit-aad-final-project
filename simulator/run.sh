#!/usr/bin/env bash
# Запуск симуляції одним командою: профіль → перевірки → збірка → прогін → підсумок.
# Опис: simulator/README.md. Профілі: simulator/profiles/*.env.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
PROFILES_DIR="$HERE/profiles"
BIN="$HERE/target/release/fp-simulator"

PROFILE="dry"
BASE_URL="http://127.0.0.1:8000"
OUT_DIR=""
CHECK_ONLY=0
ASSUME_YES=0
RECORDS_CONTAINER="${RECORDS_DB_CONTAINER:-fp-travel-records-db-1}"
ORCH_CONTAINER="${ORCHESTRATOR_CONTAINER:-fp-travel-orchestrator-1}"
EXTRA=()

usage() {
  cat <<'EOF'
Використання: simulator/run.sh [опції] [-- додаткові прапорці fp-simulator]

Опції:
  -p, --profile NAME   профіль з simulator/profiles/NAME.env (за замовчуванням: dry)
  -l, --list           показати профілі і вийти
  -o, --out DIR        каталог для результатів (за замовчуванням: artifacts/sim/NAME-ЧАС)
      --base-url URL   адреса gateway (за замовчуванням: http://127.0.0.1:8000)
      --check-only     лише перевірки стеку, без прогону
  -y, --yes            дозволити довгий живий прогін без ліміту замовлень
  -h, --help           ця довідка

Приклади:
  simulator/run.sh --list
  simulator/run.sh -p dry
  simulator/run.sh -p live-50 --check-only
  simulator/run.sh -p live-50
  simulator/run.sh -p live-soak --yes
  simulator/run.sh -p live-50 -- --seed 7

Результат: OUT/events.jsonl (усі події) і OUT/summary.txt (короткий підсумок).
EOF
}

list_profiles() {
  for f in "$PROFILES_DIR"/*.env; do
    name="$(basename "$f" .env)"
    desc="$(grep -m1 '^DESCRIPTION=' "$f" | cut -d= -f2- || true)"
    printf '  %-12s %s\n' "$name" "$desc"
  done
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -p|--profile) PROFILE="${2:?}"; shift 2 ;;
    -o|--out) OUT_DIR="${2:?}"; shift 2 ;;
    --base-url) BASE_URL="${2:?}"; shift 2 ;;
    --check-only) CHECK_ONLY=1; shift ;;
    -y|--yes) ASSUME_YES=1; shift ;;
    -l|--list) list_profiles; exit 0 ;;
    -h|--help) usage; exit 0 ;;
    --) shift; EXTRA=("$@"); break ;;
    *) echo "невідомий аргумент: $1" >&2; usage >&2; exit 2 ;;
  esac
done

# --- профіль -----------------------------------------------------------------
PROFILE_FILE="$PROFILES_DIR/$PROFILE.env"
if [[ ! -f "$PROFILE_FILE" ]]; then
  echo "немає профілю '$PROFILE' (див. --list)" >&2
  exit 2
fi

cfg() { grep -E "^$1=" "$PROFILE_FILE" | tail -n1 | cut -d= -f2- || true; }
or_default() { if [[ -n "$1" ]]; then echo "$1"; else echo "$2"; fi; }

DESCRIPTION="$(cfg DESCRIPTION)"
DRY_RUN="$(or_default "$(cfg DRY_RUN)" 0)"
CLIENTS="$(or_default "$(cfg CLIENTS)" 100)"
RATE_MIN="$(or_default "$(cfg RATE_MIN)" 20)"
RATE_MAX="$(or_default "$(cfg RATE_MAX)" 25)"
SESSION_ORDERS="$(or_default "$(cfg SESSION_ORDERS)" 15)"
DURATION_MIN="$(or_default "$(cfg DURATION_MIN)" 0)"
MAX_ORDERS="$(or_default "$(cfg MAX_ORDERS)" 0)"
SEED="$(or_default "$(cfg SEED)" 42)"
STATS_EVERY_SEC="$(or_default "$(cfg STATS_EVERY_SEC)" 30)"
APPROVAL_DELAY_MIN="$(or_default "$(cfg APPROVAL_DELAY_MIN)" 2)"
APPROVAL_DELAY_MAX="$(or_default "$(cfg APPROVAL_DELAY_MAX)" 12)"

LIVE=1
[[ "$DRY_RUN" == "1" ]] && LIVE=0

echo "профіль:   $PROFILE — $DESCRIPTION"
echo "режим:     $([[ $LIVE == 1 ]] && echo 'живий (gateway + LLM)' || echo 'dry-run (без LLM)')"
echo "клієнтів:  $CLIENTS · замовлень/хв $RATE_MIN–$RATE_MAX · seed $SEED"
echo "ліміт:     замовлень ${MAX_ORDERS} (0 = без) · тривалість ${DURATION_MIN} хв (0 = до Ctrl+C)"

# Довгий живий прогін без ліміту — лише з --yes (кожне замовлення коштує ~17 викликів LLM).
if [[ $LIVE == 1 && "$MAX_ORDERS" == "0" && "$ASSUME_YES" == "0" && "$CHECK_ONLY" == "0" ]]; then
  echo "профіль живий без ліміту замовлень. Додайте --yes, щоб запустити." >&2
  exit 3
fi

# --- перевірки ---------------------------------------------------------------
fail() { echo "ПОМИЛКА: $1" >&2; exit 1; }
warn() { echo "увага:   $1" >&2; }

command -v cargo >/dev/null 2>&1 || fail "не знайдено cargo (встановіть Rust)"

if [[ $LIVE == 1 ]]; then
  if [[ -z "${GATEWAY_API_KEY:-}" ]]; then
    grep -qE '^GATEWAY_API_KEYS=.+' "$ROOT/.env" 2>/dev/null \
      || fail "немає GATEWAY_API_KEYS у $ROOT/.env (і GATEWAY_API_KEY не задано)"
  fi
  if ! curl -fsS -m 5 "$BASE_URL/healthz" >/dev/null 2>&1; then
    fail "gateway не відповідає на $BASE_URL/healthz. Запустіть стек: kiri compose up -d"
  fi
  echo "gateway:   OK ($BASE_URL)"

  # Попередження про TLS з VPN: лише попередження, бо записи можуть бути старі.
  if logs="$(docker logs --since 2m "$ORCH_CONTAINER" 2>&1)"; then
    tls_hits="$(printf '%s\n' "$logs" | grep -c CERTIFICATE_VERIFY_FAILED || true)"
    if [[ "${tls_hits:-0}" != "0" ]]; then
      warn "в логах оркестратора за 2 хв є CERTIFICATE_VERIFY_FAILED ($tls_hits). Імовірно, увімкнено VPN."
    else
      echo "TLS:       OK (за 2 хв помилок сертифіката немає)"
    fi
  else
    warn "TLS не перевірено: docker logs недоступний (перевірте DOCKER_CONTEXT / DOCKER_CONFIG)"
  fi
fi

echo "build:     $(cd "$HERE" && cargo build --release -q 2>&1 && echo OK)"

if [[ "$CHECK_ONLY" == "1" ]]; then
  echo "перевірки пройдено (--check-only, прогін не запускався)."
  exit 0
fi

# --- результати ---------------------------------------------------------------
if [[ -z "$OUT_DIR" ]]; then
  OUT_DIR="$ROOT/artifacts/sim/$PROFILE-$(date +%Y%m%d-%H%M%S)"
fi
mkdir -p "$OUT_DIR"
EVENTS="$OUT_DIR/events.jsonl"
SUMMARY="$OUT_DIR/summary.txt"

bookings_count() {
  docker exec "$RECORDS_CONTAINER" psql -U records -d records -At -c "select count(*) from records.bookings" 2>/dev/null || echo "н/д"
}

BOOK_BEFORE="н/д"
if [[ $LIVE == 1 ]]; then
  BOOK_BEFORE="$(bookings_count)"
fi

ARGS=(--clients "$CLIENTS" --rate-min "$RATE_MIN" --rate-max "$RATE_MAX" \
      --session-orders "$SESSION_ORDERS" --seed "$SEED" --stats-every-sec "$STATS_EVERY_SEC" \
      --approval-delay-min "$APPROVAL_DELAY_MIN" --approval-delay-max "$APPROVAL_DELAY_MAX" \
      --base-url "$BASE_URL" --jsonl "$EVENTS")
[[ "$DURATION_MIN" != "0" ]] && ARGS+=(--duration-min "$DURATION_MIN")
[[ "$MAX_ORDERS" != "0" ]] && ARGS+=(--max-orders "$MAX_ORDERS")
[[ "$DRY_RUN" == "1" ]] && ARGS+=(--dry-run)

echo "вивід:     $OUT_DIR"
echo "--- старт ---"
set +e
"$BIN" "${ARGS[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
RC=$?
set -e

BOOK_AFTER="н/д"
if [[ $LIVE == 1 ]]; then
  BOOK_AFTER="$(bookings_count)"
fi

{
  echo "профіль: $PROFILE"
  echo "дата: $(date '+%Y-%m-%d %H:%M:%S')"
  echo "код виходу: $RC"
  echo "подій: $(wc -l < "$EVENTS" 2>/dev/null | tr -d ' ' || echo 0)"
  echo "бронювань у records.bookings: було $BOOK_BEFORE, стало $BOOK_AFTER"
  echo "події: $EVENTS"
} > "$SUMMARY"

echo "--- підсумок ---"
cat "$SUMMARY"
exit "$RC"
