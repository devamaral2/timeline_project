#!/usr/bin/env bash
# Hook WorktreeRemove do Claude Code: desfaz o que o claude-hook-create.sh criou
# (servidores de dev, worktree, alias no Caddy e no /etc/hosts e branch). Worktree
# com mudancas nao commitadas e mantida; branch com commits proprios tambem.
set -euo pipefail
exec 1>&2

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=./claude-hook-lib.sh
source "$SCRIPT_DIR/claude-hook-lib.sh"

command -v pnpm >/dev/null 2>&1 || export PATH="$HOME/.local/share/mise/shims:$PATH"

DIR="$(jq -er '.worktree_path')"
[ -d "$DIR" ] || exit 0
DIR="$(cd "$DIR" && pwd -P)"

cd "$SCRIPT_DIR"
MAIN_ROOT="$(main_worktree_root)"
case "$DIR" in
  "$MAIN_ROOT"/.claude/worktrees/*) ;;
  *) echo "Fora de .claude/worktrees; nada foi removido: $DIR" >&2; exit 1 ;;
esac

# Mesma recusa do teardown.sh, antecipada para nao derrubar os servidores de uma
# worktree que vai continuar existindo.
if [ -n "$(git -C "$DIR" status --porcelain)" ]; then
  echo "A worktree '$DIR' tem mudancas nao commitadas; nada foi apagado." >&2
  exit 1
fi

BRANCH="$(git -C "$DIR" branch --show-current)"
cd "$MAIN_ROOT"
stop_dev_session "$DIR"
bash "$SCRIPT_DIR/teardown.sh" "$DIR"

# Apaga a branch so se todos os commits dela ja estao na origin/main.
if [[ "$BRANCH" == claude/* ]]; then
  if git merge-base --is-ancestor "refs/heads/$BRANCH" origin/main; then
    git branch -D "$BRANCH"
  else
    echo "Branch '$BRANCH' mantida: tem commits fora da origin/main."
  fi
fi
