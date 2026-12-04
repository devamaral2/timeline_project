#!/usr/bin/env bash
# Cria uma worktree nova e a deixa rodando no navegador: pnpm install,
# portas livres, alias <slug>.braid.local (Caddy + /etc/hosts), bancos SQLite
# proprios em .data/, migrations, admin e servidores de dev. Os passos estao em
# provision-env.sh; nenhum e opcional. Nao usa Docker.
#
# Uso: bash scripts/worktree/setup.sh <caminho> [args do git worktree add...]
# Ex.:  bash scripts/worktree/setup.sh .worktrees/minha-feature -b minha-feature
# (de preferencia via `pnpm worktree:new`, que injeta o ambiente do 1Password)
#
# Ao terminar, mude para a pasta da worktree (`cd <caminho absoluto>`): o script
# roda num subshell e nao consegue alterar o diretorio de quem o chamou, entao
# o resumo final imprime o `cd` pronto. Dai em diante, rode tudo da worktree.
#
# No fim deixa a marca de "abrir o app logado" e imprime esse passo, que e de
# quem rodou o comando: so o agente controla o navegador interno.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./hook-lib.sh
source "$SCRIPT_DIR/hook-lib.sh"

if [ "$#" -lt 1 ]; then
  echo "Uso: $0 <caminho> [args do git worktree add...]" >&2
  echo "Ex.:  $0 .worktrees/minha-feature -b minha-feature" >&2
  exit 1
fi

REPO_ROOT="$(worktree_root)"
cd "$REPO_ROOT"

# Falha antes de criar qualquer coisa se um pre-requisito nao esta pronto.
bash "$SCRIPT_DIR/hosts.sh" ready

WORKTREE_PATH="$1"
shift
# Toda worktree nova parte da origin/main, nunca do HEAD de quem chamou. Se os
# argumentos criam uma branch (-b/-B) ou destacam o HEAD (--detach) e nao trazem
# ponto de partida, acrescenta origin/main. Um ponto de partida explicito (ou uma
# branch ja existente, sem -b) vence.
creates_branch=0
has_start_point=0
skip_next=0
for arg in "$@"; do
  if [ "$skip_next" -eq 1 ]; then skip_next=0; continue; fi
  case "$arg" in
    -b|-B) creates_branch=1; skip_next=1 ;;
    --detach) creates_branch=1 ;;
    -*) ;;
    *) has_start_point=1 ;;
  esac
done
if [ "$creates_branch" -eq 1 ] && [ "$has_start_point" -eq 0 ]; then
  git fetch origin main || echo "Aviso: git fetch falhou; usando a origin/main ja baixada." >&2
  set -- --no-track "$@" origin/main
fi

echo "[0/8] Criando a worktree (git worktree add)"
git worktree add "$WORKTREE_PATH" "$@"

cd "$WORKTREE_PATH"
# O carregador do 1Password (usado por `pnpm worktree:provision`) vive no
# node_modules, entao o install vem antes do provisionamento.
echo "Instalando dependencias (pnpm install)..."
pnpm install --frozen-lockfile --prefer-offline

# Usa o comando da propria worktree nova, que injeta o ambiente do 1Password e
# mantém apenas os overrides locais não secretos no .env.local.
pnpm worktree:provision

mark_open_app_pending

cat <<NEXT

FALTA UM PASSO (agente): abrir esta worktree ja logada no navegador interno,
antes de mudar a sessao de pasta e de responder ao usuario:
  1. cd $(pwd) && pnpm --silent app:open
  2. abra o LOGIN_URL no navegador interno (no T3 Code, preview_open) e confira o login
  3. rm $(pwd)/$OPEN_APP_MARKER
Detalhes: $(pwd)/.agents/skills/abrir-app/SKILL.md
NEXT
