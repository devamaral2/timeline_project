#!/usr/bin/env bash
# Hook WorktreeCreate do Claude Code (.claude/settings.json). Substitui a criacao
# padrao: cria a worktree com `pnpm worktree:new`, que ja provisiona e deixa os
# servidores de dev no ar em segundo plano.
#
# Contrato do hook: recebe JSON com `name` no stdin e devolve no stdout SO o
# caminho da worktree. Saida diferente de zero faz a criacao falhar. Todo o resto
# vai para <git-common-dir>/braid-hooks/<slug>.log, que sobrevive a uma falha.
set -euo pipefail

# fd 3 e o stdout que o Claude le; qualquer outra saida vai para o stderr.
exec 3>&1 1>&2

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./claude-hook-lib.sh
source "$SCRIPT_DIR/claude-hook-lib.sh"

# O app desktop roda o hook com um ambiente reduzido (PATH e variaveis CLAUDE*):
# completa o PATH e busca o acesso ao 1Password no arquivo que a sessao grafica
# usa. So essas duas variaveis saem de la; nada e impresso.
command -v pnpm >/dev/null 2>&1 || export PATH="$HOME/.local/share/mise/shims:$PATH"
OP_ENV_FILE="${BRAID_OP_ENV_FILE:-$HOME/.config/uwsm/env.d/90-secrets}"
for var in OP_SERVICE_ACCOUNT_TOKEN OP_ENVIRONMENT_ID; do
  if [ -z "${!var:-}" ] && [ -r "$OP_ENV_FILE" ]; then
    # shellcheck source=/dev/null
    value="$(set +eu; . "$OP_ENV_FILE" >/dev/null 2>&1; printf '%s' "${!var}")"
    [ -z "$value" ] || export "$var=$value"
  fi
  if [ -z "${!var:-}" ]; then
    echo "$var ausente: defina no ambiente ou em $OP_ENV_FILE (BRAID_OP_ENV_FILE troca o arquivo)." >&2
    exit 1
  fi
done
unset value

INPUT="$(cat)"
NAME="$(jq -er '.name' <<<"$INPUT")"
SLUG="$(slugify "$NAME")"
[ -n "$SLUG" ] || { echo "Nome de worktree invalido: '$NAME'" >&2; exit 1; }

# Sempre a partir da principal: uma sessao aberta dentro de uma worktree nao pode
# aninhar a nova dentro dela, nem vazar o .env.local dela para o provisionamento.
cd "$SCRIPT_DIR"
MAIN_ROOT="$(main_worktree_root)"
cd "$MAIN_ROOT"

DIR="$MAIN_ROOT/.claude/worktrees/$SLUG"
BRANCH="claude/$SLUG"
LOG_DIR="$(git rev-parse --path-format=absolute --git-common-dir)/braid-hooks"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/$SLUG.log"
printf '\n=== %s WorktreeCreate %s\n' "$(date -Is)" "$INPUT" >>"$LOG"

# Uma criacao por vez: em paralelo, disputariam portas, Caddyfile e /etc/hosts.
exec 9>"$LOG_DIR/lock"
flock -w 600 9 || { echo "Outra criacao de worktree segura a trava ha mais de 10 minutos." >&2; exit 1; }

# Fecha os fds 3 e 9 nos filhos: os servidores de dev sobrevivem ao hook e, se os
# herdassem, o Claude ficaria esperando o stdout e a trava nunca seria solta.
run() { "$@" </dev/null >>"$LOG" 2>&1 3>&- 9>&-; }

created_dir=0
created_branch=0
on_exit() {
  local status=$?
  [ "$status" -eq 0 ] && return
  echo "Falha ao preparar a worktree '$SLUG'. Fim do log ($LOG):" >&2
  tail -n 30 "$LOG" >&2 || true
  # So desfaz o que esta execucao criou, para a proxima tentativa comecar limpa.
  if [ "$created_dir" -eq 1 ] && [ -d "$DIR" ]; then
    node "$SCRIPT_DIR/dev-processes.mjs" stop "$DIR" || true
    TEARDOWN_FORCE=1 run bash "$SCRIPT_DIR/teardown.sh" "$DIR" || echo "Aviso: remova a mao: $DIR" >&2
  fi
  if [ "$created_branch" -eq 1 ] && [ ! -d "$DIR" ]; then
    git branch -q -D "$BRANCH" 2>/dev/null || true
  fi
}
trap on_exit EXIT
trap 'exit 130' INT TERM

if [ -e "$DIR" ]; then
  if [ "$(git -C "$DIR" rev-parse --show-toplevel 2>/dev/null || true)" != "$DIR" ]; then
    echo "$DIR ja existe e nao e uma worktree." >&2
    exit 1
  fi
  echo "A worktree ja existe; reprovisionando (idempotente)." >>"$LOG"
  run pnpm --dir "$DIR" worktree:provision
else
  run git fetch origin main || echo "Aviso: git fetch falhou; usando a origin/main ja baixada." >>"$LOG"
  if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
    add_args=("$BRANCH")
  else
    add_args=(--no-track -b "$BRANCH" origin/main)
    created_branch=1
  fi
  created_dir=1
  run pnpm worktree:new "$DIR" "${add_args[@]}"
fi

mkdir -p "$DIR/.agents/runtime"
: >"$DIR/$OPEN_APP_MARKER"
printf '%s\n' "$DIR" >&3
