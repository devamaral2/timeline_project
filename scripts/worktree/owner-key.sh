#!/usr/bin/env bash
# Da a esta worktree a chave de acesso do dono da maquina (ADR 0037). Idempotente.
#
# O dono da maquina (o modelo `claude_code`, o box local) nao e um id combinado a mao: e o usuario que o auth devolve para a chave de
# acesso (`bak_`) que a maquina guarda em BRAID_OWNER_ACCESS_KEY, no `.env.local`. Cada worktree tem o proprio banco do auth, logo o
# proprio admin: este script cria a chave dele (ou reaproveita a que ja vale) e a grava no `.env.local`, onde antes se gravava o id.
# A chave e segredo: so aparece no `.env.local` (modo 600); nunca no terminal, no log nem em argumento de processo. Remove tambem o
# `MCP_OWNER_USER_ID` e o `AGENT_BOX_LOCAL_OWNER_USER_ID` que uma versao anterior deixou la.
#
# Uso: bash scripts/worktree/owner-key.sh [email]   (padrao: admin@admin.com). O provisionamento ja o roda. A principal nao muda.
# Saida: a primeira linha e `owner-key=issued` (chave nova: reinicie os servidores) ou `owner-key=reused`.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

cd "$(worktree_root)"
if [ "$(worktree_root)" = "$(main_worktree_root)" ]; then
  echo "Esta e a worktree principal: o dono dela e a chave que a pessoa guarda em BRAID_OWNER_ACCESS_KEY no .env.local." >&2
  exit 1
fi
EMAIL="${1:-admin@admin.com}"
ENV_FILE=".env.local"

# A saida da CLI traz a chave: fica numa variavel e nunca vai ao log. A chave guardada chega a ela pelo ambiente, nunca por argumento.
ISSUED="$(BRAID_OWNER_ACCESS_KEY="$(read_env_var "$ENV_FILE" BRAID_OWNER_ACCESS_KEY)" pnpm --silent --filter @repo/auth run owner-key --email "$EMAIL")"
field() { printf '%s\n' "$ISSUED" | sed -n -E "s/^$1=(.+)$/\\1/p" | head -1; }
STATUS="$(field status)"

case "$STATUS" in
  issued)
    KEY="$(field key)"
    if [ -z "$KEY" ]; then
      echo "A CLI da chave nao devolveu a chave nova." >&2
      exit 1
    fi
    set_env_var "$ENV_FILE" BRAID_OWNER_ACCESS_KEY "$KEY"
    ;;
  reused) ;;
  *)
    echo "A CLI da chave do dono respondeu algo inesperado." >&2
    exit 1
    ;;
esac
drop_env_var "$ENV_FILE" MCP_OWNER_USER_ID
drop_env_var "$ENV_FILE" AGENT_BOX_LOCAL_OWNER_USER_ID

echo "owner-key=$STATUS"
if [ "$STATUS" = "issued" ]; then
  echo "Chave do dono da maquina criada para ${EMAIL} e gravada em ${ENV_FILE}."
else
  echo "Chave do dono da maquina ja vale para ${EMAIL}."
fi
