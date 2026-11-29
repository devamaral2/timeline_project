#!/usr/bin/env bash
# Hook SessionStart do Claude Code. Um hook nao controla o Browser pane, entao
# pede ao Claude, via contexto da sessao, o que so ele faz: abrir o app logado.
#   - worktree recem-criada (marca do claude-hook-create.sh): abrir o app;
#   - worktree sem ambiente (criada sem o hook): provisionar e abrir o app.
# Na principal e nas demais worktrees ja prontas nao diz nada.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./claude-hook-lib.sh
source "$SCRIPT_DIR/claude-hook-lib.sh"

CWD="$(jq -r '.cwd // empty')"
cd "${CWD:-$PWD}" 2>/dev/null || exit 0
ROOT="$(worktree_root 2>/dev/null)" || exit 0
[ "$ROOT" != "$(main_worktree_root)" ] || exit 0

OPEN_STEPS="1. Rode \`pnpm app:open\` pelo Bash, em segundo plano, dentro de $ROOT. Ele sobe web/api/auth se estiverem parados e imprime APP_URL e LOGIN_URL.
2. Assim que a LOGIN_URL sair (vale uma visita, por 5 minutos), abra-a com preview_start({url: LOGIN_URL}). Esse link faz o login de admin@admin.com sozinho: o script le a senha do 1Password. Nao leia, nao imprima e nao digite a senha.
3. Confira com read_page que o app abriu logado, e nao na tela de login.
4. So depois disso, apague $ROOT/$OPEN_APP_MARKER (se existir).
5. Informe ao usuario o resultado e o link https://<WORKTREE_SLUG do .env.local>.braid.local:8443."

if [ -f "$ROOT/$OPEN_APP_MARKER" ]; then
  INTRO="Worktree recem-criada e provisionada em $ROOT. Antes de atender o pedido do usuario, faca:"
  MESSAGE="$INTRO
$OPEN_STEPS"
elif ! grep -q '^WORKTREE_SLUG=' "$ROOT/.env.local" 2>/dev/null; then
  INTRO="A worktree $ROOT ainda nao foi provisionada. Antes de atender o pedido do usuario, rode pelo Bash, em segundo plano e dentro dela, \`pnpm install --frozen-lockfile --prefer-offline && pnpm worktree:provision\` e espere terminar com sucesso. Depois faca:"
  MESSAGE="$INTRO
$OPEN_STEPS"
else
  exit 0
fi

jq -n --arg context "$MESSAGE" \
  '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $context}}'
