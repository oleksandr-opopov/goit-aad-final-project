#!/usr/bin/env bash
# Збирає логи проєкту fp-travel у локальну папку для аналізу.
#
# Що береться і звідки:
#   1. stdout/stderr кожного контейнера проєкту  -> docker logs (Python: logging у stderr;
#      Rust-сервіси: JSON через tracing). Рядки з часом UTC.
#   2. Файли-журнали у volume-ах (артефакти агентів і оцінок):
#      trajectory.json, approval_log.jsonl (fp-travel_artifacts),
#      eval_results.json, trajectory_evals.json, red_team_results.json (fp-travel_eval-results),
#      agent_state.db, outbox.db (fp-travel_agent-state) -> архів .tar.gz.
#   3. Журнал PostgreSQL (records-db) тут не дублюємо: для нього є scripts/backup_postgres.sh.
#
# Використання:
#   scripts/collect_logs.sh                 # усі логи контейнерів, увесь доступний час
#   SINCE=2h scripts/collect_logs.sh        # лише останні 2 години контейнерних логів
#   DOCKER_CONTEXT=kiri scripts/collect_logs.sh
#
# Результат: logs/<UTC-мітка>/ (каталог git-ignored). Нічого не змінює в контейнерах і volume-ах:
# volume-и монтуються лише для читання, контейнери не перезапускаються.
set -euo pipefail

PROJECT="${COMPOSE_PROJECT:-fp-travel}"
SINCE="${SINCE:-}"
IMAGE="${COLLECT_IMAGE:-fp-mcp-travel:dev}"  # образ з tar; вже зібраний для проєкту
VOLUMES=(fp-travel_artifacts fp-travel_eval-results fp-travel_agent-state)

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="${1:-logs/$STAMP}"
mkdir -p "$OUT_DIR/containers" "$OUT_DIR/volumes"
MANIFEST="$OUT_DIR/MANIFEST.txt"
{
  echo "collected_at_utc: $STAMP"
  echo "compose_project: $PROJECT"
  echo "since: ${SINCE:-all}"
} > "$MANIFEST"

# 1. Контейнери: кожен контейнер проєкту пишеться в свій файл; помилка одного не зупиняє збір.
while IFS= read -r name; do
  [ -n "$name" ] || continue
  args=(logs --timestamps)
  [ -n "$SINCE" ] && args+=(--since "$SINCE")
  if docker "${args[@]}" "$name" > "$OUT_DIR/containers/$name.log" 2>&1; then
    status="ok"
  else
    status="error"
  fi
  lines=$(wc -l < "$OUT_DIR/containers/$name.log" | tr -d ' ')
  echo "container $name: $status, $lines lines" >> "$MANIFEST"
done < <(docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Names}}')

# 2. Volume-и: архів читається з монтування :ro, сам volume не змінюється.
for vol in "${VOLUMES[@]}"; do
  if docker volume inspect "$vol" > /dev/null 2>&1; then
    docker run --rm -v "$vol:/v:ro" --entrypoint tar "$IMAGE" -C /v -czf - . > "$OUT_DIR/volumes/$vol.tar.gz"
    echo "volume $vol: $(du -h "$OUT_DIR/volumes/$vol.tar.gz" | cut -f1)" >> "$MANIFEST"
  else
    echo "volume $vol: not found" >> "$MANIFEST"
  fi
done

# Перевірка: архіви читаються, інакше збір вважаємо пошкодженим.
for f in "$OUT_DIR"/volumes/*.tar.gz; do
  [ -e "$f" ] || continue
  gzip -t "$f"
done

echo "Logs written to $OUT_DIR"
cat "$MANIFEST"
