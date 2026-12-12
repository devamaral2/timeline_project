#!/usr/bin/env bash
# Prepara uma worktree que JA existe e deixa a marca para o agente abrir o app
# logado. E a acao do T3 Code que roda na criacao de worktree (t3.json): o T3
# cria a worktree por conta propria, sem os hooks do Claude Code, e isso vale
# para qualquer provider. Tambem serve para uma worktree criada sem preparo.
# Idempotente. Nao serve para a principal.
#
# Uso: bash scripts/worktree/t3-setup.sh   (de dentro da worktree; o T3 informa
#      o caminho em T3CODE_WORKTREE_PATH)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./hook-lib.sh
source "$SCRIPT_DIR/hook-lib.sh"

cd "${T3CODE_WORKTREE_PATH:-$PWD}"
ROOT="$(worktree_root)"
cd "$ROOT"
if [ "$ROOT" = "$(main_worktree_root)" ]; then
  echo "Esta e a worktree principal ($ROOT); nada a preparar." >&2
  exit 1
fi

load_hook_environment
acquire_provision_lock

# O provision migra app.db, agents.db e auth.db, sobe web, api, auth e o worker e confere os quatro.
# O install vem antes: o carregador do 1Password usado pelo provision vive no node_modules.
pnpm install --frozen-lockfile --prefer-offline 9>&-
pnpm worktree:provision 9>&-

mark_open_app_pending
echo "Worktree pronta. O proximo agente nela abre o app logado."
