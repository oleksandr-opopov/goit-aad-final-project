#!/usr/bin/env bash
# Логічна резервна копія PostgreSQL (records-db): схеми records, feedback, orchestrator.
# Використання: scripts/backup_postgres.sh [каталог_для_копій]
# Дамп у форматі custom (pg_dump -Fc), після запису перевіряється pg_restore --list.
# Ключі й паролі не виводяться; ім'я користувача беремо з .env лише за шаблоном.
set -euo pipefail

CONTAINER="${RECORDS_DB_CONTAINER:-fp-travel-records-db-1}"
OUT_DIR="${1:-backups}"
DB="${POSTGRES_DB:-$(grep -E '^POSTGRES_DB=' .env 2>/dev/null | cut -d= -f2- || true)}"
DB="${DB:-fp}"
PGUSER_NAME="${POSTGRES_USER:-$(grep -E '^POSTGRES_USER=' .env 2>/dev/null | cut -d= -f2- || true)}"
PGUSER_NAME="${PGUSER_NAME:-fp_admin}"

mkdir -p "$OUT_DIR"
STAMP="$(date +%Y%m%dT%H%M%S)"
FILE="$OUT_DIR/fp-$STAMP.dump"

docker exec "$CONTAINER" pg_dump -U "$PGUSER_NAME" -d "$DB" -Fc > "$FILE"
docker exec -i "$CONTAINER" pg_restore --list > /dev/null < "$FILE"
echo "backup ok: $FILE ($(wc -c < "$FILE" | tr -d ' ') bytes), archive verified"
