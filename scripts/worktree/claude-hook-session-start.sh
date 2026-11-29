#!/usr/bin/env bash
# Hook SessionStart do Claude Code. Um hook nao controla o Browser pane, entao
# pede ao Claude, via contexto da sessao, o que so ele faz: abrir o app logado.
#   - worktree recem-criada (marca do claude-hook-create.sh ou do t3-setup.sh):
#     abrir o app;
#   - worktree sem ambiente (criada sem o hook): provisionar e abrir o app.
# Na principal e nas demais worktrees ja prontas nao diz nada.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./hook-lib.sh
source "$SCRIPT_DIR/hook-lib.sh"

CWD="$(jq -r '.cwd // empty')"
cd "${CWD:-$PWD}" 2>/dev/null || exit 0
ROOT="$(worktree_root 2>/dev/null)" || exit 0
[ "$ROOT" != "$(main_worktree_root)" ] || exit 0

OPEN_STEPS="1. Abra o app logado seguindo $ROOT/.agents/skills/abrir-app/SKILL.md, no navegador interno que voce tiver.
2. So depois de confirmar o login, apague $ROOT/$OPEN_APP_MARKER (se existir).
3. Informe ao usuario o resultado e os dois links: o APP_URL (localhost), onde a sessao esta aberta, e https://<WORKTREE_SLUG do .env.local>.braid.local:8443, que pede login."

if [ -f "$ROOT/$OPEN_APP_MARKER" ]; then
  INTRO="Worktree recem-criada e provisionada em $ROOT. Antes de atender o pedido do usuario, faca:"
  MESSAGE="$INTRO
$OPEN_STEPS"
elif ! grep -q '^WORKTREE_SLUG=' "$ROOT/.env.local" 2>/dev/null; then
  INTRO="A worktree $ROOT ainda nao foi provisionada. Antes de atender o pedido do usuario, rode pelo Bash, em segundo plano e dentro dela, \`bash scripts/worktree/t3-setup.sh\` (espera outra preparacao em andamento) e aguarde terminar com sucesso. Depois faca:"
  MESSAGE="$INTRO
$OPEN_STEPS"
else
  exit 0
fi

jq -n --arg context "$MESSAGE" \
  '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $context}}'
