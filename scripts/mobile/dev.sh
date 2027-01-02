#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT_DIR"

env_file="${BRAID_ENV_FILE:-.env.local}"
if [ ! -f "$env_file" ] && [ -f .env ]; then
  env_file=.env
fi

read_env() {
  local key="$1" fallback="$2"
  if [ -f "$env_file" ]; then
    local value
    value="$(grep -m1 -E "^${key}=" "$env_file" | sed -E "s/^${key}=//" || true)"
    if [ -n "$value" ]; then
      printf '%s\n' "$value"
      return
    fi
  fi
  printf '%s\n' "$fallback"
}

# O app de debug so fala com o Auth, que confere o bearer e repassa /api/* a API com o cracha (ADR 0070). A porta da API nao
# vai para o aparelho: ela responde 401 a quem chega sem o cracha.
AUTH_PORT="$(read_env AUTH_PORT 3002)"
# A porta que o APK de debug procura no aparelho: o padrao de braid.authUrl em apps/mobile/app/build.gradle.kts.
APP_AUTH_PORT=3002

command -v adb >/dev/null 2>&1 || {
  echo "adb não foi encontrado no PATH; instale o Android SDK Platform-Tools." >&2
  exit 1
}

adb reverse "tcp:${APP_AUTH_PORT}" "tcp:${AUTH_PORT}"
# Quem aponta braid.authUrl para a porta real do Auth tambem chega a ele.
if [ "$AUTH_PORT" != "$APP_AUTH_PORT" ]; then
  adb reverse "tcp:${AUTH_PORT}" "tcp:${AUTH_PORT}"
fi

pnpm --filter @repo/mobile run android
