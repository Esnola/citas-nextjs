#!/usr/bin/env bash
# Native Linux deployment. Run as the non-root app owner, not root.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export PATH="${CITAS_NODE_BIN:-/opt/citas-node/bin}:$PATH"
ENV_FILE="${ENV_FILE:-/etc/citas/citas.env}"
SERVICE="citas.service"
BRANCH="${DEPLOY_BRANCH:-main}"
fail() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -ne 0 ] || fail 'Run as the app owner: sudo -u citas bash /srv/citas/scripts/deploy.sh'
for command in git node pnpm stat sudo mktemp cp rm; do
  command -v "$command" >/dev/null || fail "Missing $command; install the documented Node/pnpm/native-host prerequisites."
done
[ -f "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || fail 'Missing readable private env; provision /etc/citas/citas.env for the app owner first.'
[ "$(stat -c %a "$ENV_FILE")" = 600 ] || fail 'Run chmod 600 on the private env file.'
[ "$(stat -c %u "$ENV_FILE")" = "$(id -u)" ] || fail 'The private env must be owned by the app user; fix its ownership before deploying.'
[ "$(git branch --show-current)" = "$BRANCH" ] || fail 'Check out the deployment branch first; do not deploy a detached or unrelated branch.'
[ -z "$(git status --porcelain)" ] || fail 'Working tree is dirty; commit or preserve changes before deploying.'
# This file is a trusted, server-managed, shell-compatible environment (no secrets printed).
set -a
. "$ENV_FILE"
set +a
[ "${NODE_ENV:-}" = production ] || fail 'Set NODE_ENV=production in the private env.'
[ "${NOTIFICATIONS_ENABLED:-}" = false ] || fail 'This safe deploy path requires NOTIFICATIONS_ENABLED=false; do not enable workflows here.'
[ -n "${MIGRATION_DATABASE_URL:-}" ] || fail 'Provision the dedicated citas_migrator URL in the private env.'
# Detect missing GitHub deploy-key access before changing dependencies/schema or stopping the app.
# Remote must use a read-only deploy key, never an embedded token.
git pull --ff-only origin "$BRANCH"
# Next rewrites this tracked generated file from .next/dev/types to .next/types.
# Preserve the clean checkout copy even on build failure, so the next deploy can run.
generated_env_backup="$(mktemp)"
cp next-env.d.ts "$generated_env_backup"
cleanup_generated_env() {
  cp "$generated_env_backup" next-env.d.ts
  rm -f "$generated_env_backup"
}
trap cleanup_generated_env EXIT
# Stop before dependency/schema changes and the in-place .next build.
# Failure deliberately leaves the service stopped; do not restore old code over a new schema.
sudo -n /usr/bin/systemctl stop "$SERVICE"
printf '%s\n' 'Maintenance window started; install/migration/build failure leaves citas stopped. No tests, lint or typecheck are run.'
pnpm install --frozen-lockfile --prod=false
pnpm db:migrate
CITAS_DEPLOY_SKIP_TYPECHECK=true pnpm build
sudo -n /usr/bin/systemctl restart "$SERVICE"
sudo -n /usr/bin/systemctl is-active "$SERVICE"
printf '%s\n' 'Build/restart complete. Verify /api/health and the user-facing flow separately; this is not delivery proof.'
