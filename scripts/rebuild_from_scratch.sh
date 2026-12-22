#!/usr/bin/env bash
# Повна перебудова стеку fp-travel з нуля (Q-12, Q-32).
#
# Що робить:
#   1. Нагадування про VPN (Zscaler ламає TLS до LLM, Q-32) — підтверджується CONFIRM_VPN_OFF=1 або інтерактивно.
#   2. Видаляє контейнери проєкту (без томів). Образи пересобирає всі заново.
#   3. Піднімає стек одним разом, чекає healthy, запускає scripts/healthcheck.py і тести.
#   4. Лог пише у logs/rebuild/<UTC-мітка>.log.
#
# Томи (БД, ChromaDB, NATS, Langfuse, artifacts) за замовчуванням НЕ видаляються.
# --wipe-volumes видаляє томи fp-travel_* після введення YES. Це незворотно.
# .env не змінюється: сценарій його лише читає через compose.
#
# Використання:
#   CONFIRM_VPN_OFF=1 scripts/rebuild_from_scratch.sh
#   CONFIRM_VPN_OFF=1 scripts/rebuild_from_scratch.sh --wipe-volumes
#   CONFIRM_VPN_OFF=1 scripts/rebuild_from_scratch.sh --skip-tests

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROJECT=fp-travel
CTX=kiri
WIPE=0
RUN_TESTS=1
for arg in "$@"; do
  case "$arg" in
    --wipe-volumes) WIPE=1 ;;
    --skip-tests) RUN_TESTS=0 ;;
    *) echo "невідомий аргумент: $arg" >&2; exit 2 ;;
  esac
done

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_DIR="$ROOT/logs/rebuild"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/$STAMP.log"
exec > >(tee -a "$LOG") 2>&1

step() { echo; echo "== $* ($(date -u +%H:%M:%S)) =="; }

# Тимчасовий DOCKER_CONFIG без credential helper: без нього збірка падає на docker-credential-desktop (Kiri).
DCFG="$(mktemp -d)"
trap 'rm -rf "$DCFG"' EXIT
[ -d "$HOME/.docker/contexts" ] && cp -R "$HOME/.docker/contexts" "$DCFG/"
echo '{}' > "$DCFG/config.json"

step "VPN"
if [ "${CONFIRM_VPN_OFF:-0}" != "1" ]; then
  if [ -t 0 ]; then
    read -r -p "VPN (Zscaler) вимкнено? Введіть y для продовження: " ans
    [ "$ans" = "y" ] || { echo "зупинено: спершу вимкніть VPN (Q-32)"; exit 3; }
  else
    echo "зупинено: задайте CONFIRM_VPN_OFF=1 після вимкнення VPN (Q-32)"; exit 3
  fi
fi

step "Видалення контейнерів проєкту $PROJECT"
kiri compose -p "$PROJECT" down --remove-orphans || true
docker --context "$CTX" ps -aq --filter "label=com.docker.compose.project=$PROJECT" \
  | xargs -r docker --context "$CTX" rm -f

if [ "$WIPE" = "1" ]; then
  step "Видалення томів $PROJECT (незворотно)"
  VOLS="$(docker --context "$CTX" volume ls -q --filter "name=^${PROJECT}_" || true)"
  if [ -z "$VOLS" ]; then
    echo "томів $PROJECT немає"
  else
    echo "буде видалено:"; echo "$VOLS"
    if [ -t 0 ]; then
      read -r -p "Введіть YES, щоб видалити ці томи: " ans
      [ "$ans" = "YES" ] || { echo "скасовано, томи збережено"; exit 3; }
    else
      echo "зупинено: --wipe-volumes у неінтерактивному режимі не виконується"; exit 3
    fi
    echo "$VOLS" | xargs docker --context "$CTX" volume rm
  fi
fi

step "Збірка образів"
BUILDS=(
  "mcp-travel/Dockerfile fp-mcp-travel:dev"
  "crew-agents/Dockerfile fp-crew-agents:dev"
  "orchestrator/Dockerfile fp-orchestrator:dev"
  "gateway/Dockerfile fp-gateway:dev"
  "partner-mock/Dockerfile fp-partner-mock:dev"
  "records-service/Dockerfile fp-records-service:dev"
  "feedback-service/Dockerfile fp-feedback-service:dev"
  "eval-runner/Dockerfile fp-eval-runner:dev"
)
for pair in "${BUILDS[@]}"; do
  read -r dockerfile tag <<<"$pair"
  echo "-- $tag"
  DOCKER_CONFIG="$DCFG" docker --context "$CTX" build -f "$dockerfile" -t "$tag" .
done

step "Підйом стеку (без повторної збірки)"
kiri compose -p "$PROJECT" up -d --no-build

step "Очікування healthy"
healthy=0
for _ in $(seq 1 60); do
  pending="$(docker ps --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Status}}' \
    | grep -cE 'starting|unhealthy' || true)"
  if [ "$pending" = "0" ]; then healthy=1; break; fi
  sleep 5
done
[ "$healthy" = "1" ] || echo "попередження: не всі контейнери healthy за 5 хв; див. healthcheck нижче"

step "Перевірка здоров'я (scripts/healthcheck.py)"
HC_RC=0
python3 scripts/healthcheck.py || HC_RC=$?
echo "healthcheck exit=$HC_RC (0 справно, 1 некритичний збій, 2 критичний збій)"

TEST_RC=0
if [ "$RUN_TESTS" = "1" ]; then
  step "Тести кореня (.venv)"
  .venv/bin/python -m pytest -q || TEST_RC=$?
  if [ -x crew-agents/.venv/bin/python ] && [ -d crew-agents/tests ]; then
    step "Тести crew-agents"
    (cd crew-agents && .venv/bin/python -m pytest -q) || TEST_RC=$?
  fi
fi

step "Підсумок"
echo "лог: $LOG"
echo "healthcheck exit=$HC_RC, tests exit=$TEST_RC"
[ "$HC_RC" -eq 0 ] && [ "$TEST_RC" -eq 0 ]
