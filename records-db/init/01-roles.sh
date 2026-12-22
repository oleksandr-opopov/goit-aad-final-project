#!/bin/sh
# Ролі та схеми для сервісів із власними даними (TZ §7): кожен сервіс має лише свою схему і свою роль.
# Виконується один раз при першому створенні тому. Паролі приходять із .env через compose.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
CREATE ROLE records_svc LOGIN PASSWORD '$RECORDS_DB_PASSWORD';
CREATE ROLE feedback_svc LOGIN PASSWORD '$FEEDBACK_DB_PASSWORD';
CREATE ROLE orchestrator_svc LOGIN PASSWORD '$ORCH_DB_PASSWORD';
CREATE SCHEMA records AUTHORIZATION records_svc;
CREATE SCHEMA feedback AUTHORIZATION feedback_svc;
CREATE SCHEMA orchestrator AUTHORIZATION orchestrator_svc;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
EOSQL
