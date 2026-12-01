#!/usr/bin/env bash
# Hook SessionStart do Antigravity (.agents/hooks.json).
# Equivalente ao claude-hook-session-start.sh, no contrato JSON do Antigravity
# (entrada camelCase em stdin; saida `{}` ou `{"injectSteps": [...]}` em stdout).
#
#   - worktree recem-criada (marca .agents/runtime/abrir-app-pendente):
#     instrui o agente a abrir o app logado no subagente browser;
#   - worktree sem ambiente (sem WORKTREE_SLUG no .env.local):
#     instrui o agente a rodar `bash scripts/worktree/t3-setup.sh` e depois abrir o app.
# Na worktree principal e nas demais worktrees ja prontas, devolve `{}`.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./hook-lib.sh
source "$SCRIPT_DIR/hook-lib.sh"

INPUT="$(cat || true)"
CWD="$(jq -r '.cwd // .workspacePaths[0] // empty' <<<"$INPUT" 2>/dev/null || true)"
if [ -n "$CWD" ]; then
  cd "$CWD" 2>/dev/null || { printf '{}\n'; exit 0; }
else
  cd "$SCRIPT_DIR/../.." 2>/dev/null || { printf '{}\n'; exit 0; }
fi

ROOT="$(worktree_root 2>/dev/null)" || { printf '{}\n'; exit 0; }
MAIN_ROOT="$(main_worktree_root 2>/dev/null)" || { printf '{}\n'; exit 0; }
if [ "$ROOT" = "$MAIN_ROOT" ]; then
  printf '{}\n'
  exit 0
fi

OPEN_STEPS="1. Abra o app logado seguindo $ROOT/.agents/skills/abrir-app/SKILL.md, usando o subagente browser (TypeName: \"browser\", Model: \"flash\").
2. So depois de confirmar o login, apague $ROOT/$OPEN_APP_MARKER (se existir).
3. Informe ao usuario o resultado e os dois links: o APP_URL (localhost), onde a sessao esta aberta, e https://<WORKTREE_SLUG do .env.local>.braid.local:8443, que pede login.
Subagente ou tarefa delegada deixa estes passos com quem o chamou."

if [ -f "$ROOT/$OPEN_APP_MARKER" ]; then
  INTRO="Worktree recem-criada e provisionada em $ROOT. Antes de atender o pedido do usuario, faca:"
  MESSAGE="$INTRO
$OPEN_STEPS"
elif ! grep -q '^WORKTREE_SLUG=' "$ROOT/.env.local" 2>/dev/null; then
  INTRO="A worktree $ROOT ainda nao foi provisionada. Antes de atender o pedido do usuario, rode dentro dela \`bash scripts/worktree/t3-setup.sh\` (com BypassSandbox: true se precisar de rede, 1Password ou Caddy; o script espera outra preparacao em andamento) e aguarde terminar com sucesso. Depois faca:"
  MESSAGE="$INTRO
$OPEN_STEPS"
else
  printf '{}\n'
  exit 0
fi

jq -n --arg msg "$MESSAGE" \
  '{injectSteps: [{systemMessage: {systemMessage: $msg}}]}'
