#!/usr/bin/env bash
# Prepara PostgreSQL local (EnvKit, DBngin, Homebrew...) sin Docker.
# Crea la base, los roles citas_migrator/citas_app y las extensiones, usando
# las URLs de .env.local. Idempotente: se puede ejecutar de nuevo.
# Variables opcionales: PSQL (ruta a psql), PGSUPERUSER (por defecto postgres),
# PGPASSWORD si tu superusuario local la necesita.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env.local}"
[ -f "$ENV_FILE" ] || { echo "Falta $ENV_FILE. Ejecuta: cp .env.example .env.local"; exit 1; }

get() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
url_user() { printf '%s' "$1" | sed -E 's#^[a-z]+://([^:@/]+).*#\1#'; }
url_pass() { printf '%s' "$1" | sed -E 's#^[a-z]+://[^:@/]+:([^@]*)@.*#\1#'; }
url_host() { printf '%s' "$1" | sed -E 's#^[^@]*@([^:/]+).*#\1#'; }
url_port() { printf '%s' "$1" | sed -E 's#^[^@]*@[^:/]+:?([0-9]*)/.*#\1#'; }
url_db() { printf '%s' "$1" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#'; }

APP_URL="$(get DATABASE_URL)"; MIG_URL="$(get MIGRATION_DATABASE_URL)"
[ "$(url_user "$APP_URL")" = citas_app ] || { echo "DATABASE_URL debe usar el usuario citas_app"; exit 1; }
[ "$(url_user "$MIG_URL")" = citas_migrator ] || { echo "MIGRATION_DATABASE_URL debe usar el usuario citas_migrator"; exit 1; }
APP_PW="$(url_pass "$APP_URL")"; MIG_PW="$(url_pass "$MIG_URL")"
for p in "$APP_PW" "$MIG_PW"; do
  case "$p" in ""|CHANGE_ME|APP_PASSWORD|MIGRATOR_PASSWORD|postgres*://*) echo "Pon contraseñas reales en las dos URLs de $ENV_FILE"; exit 1;; esac
done
DB="$(url_db "$MIG_URL")"
[ "$DB" = "$(url_db "$APP_URL")" ] || { echo "Las dos URLs deben apuntar a la misma base de datos"; exit 1; }
HOST="$(url_host "$MIG_URL")"; PORT="$(url_port "$MIG_URL")"; PORT="${PORT:-5432}"
case "$HOST" in localhost|127.0.0.1) ;; *) echo "Este script es solo para PostgreSQL local"; exit 1;; esac

ENVKIT_PSQL="$HOME/Library/Application Support/EnvKit/services/postgres/17.2/bin/psql"
PSQL="${PSQL:-$(command -v psql || true)}"
[ -n "$PSQL" ] || PSQL="$ENVKIT_PSQL"
[ -x "$PSQL" ] || { echo "No encuentro psql. Indica su ruta: PSQL=/ruta/a/psql pnpm db:setup"; exit 1; }
SU="${PGSUPERUSER:-postgres}"

run() { "$PSQL" -X -q -v ON_ERROR_STOP=1 -h "$HOST" -p "$PORT" -U "$SU" "$@"; }

run -d postgres -v db="$DB" <<'SQL'
SELECT 'CREATE ROLE citas_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'citas_migrator') \gexec
SELECT 'CREATE ROLE citas_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'citas_app') \gexec
SELECT format('CREATE DATABASE %I', :'db')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
SQL

run -d postgres -v mig_pw="$MIG_PW" -v app_pw="$APP_PW" <<'SQL'
ALTER ROLE citas_migrator PASSWORD :'mig_pw';
ALTER ROLE citas_app PASSWORD :'app_pw';
SQL

run -d "$DB" -v db="$DB" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC', :'db') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO citas_migrator, citas_app', :'db') \gexec
GRANT USAGE, CREATE ON SCHEMA public TO citas_migrator;
GRANT USAGE ON SCHEMA public TO citas_app;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SQL

echo "PostgreSQL local listo: base $DB, roles citas_migrator y citas_app, extensiones instaladas."
echo "Siguiente: pnpm db:migrate && pnpm db:seed && pnpm dev"
