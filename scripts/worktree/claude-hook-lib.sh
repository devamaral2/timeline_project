# Helpers dos hooks do Claude Code. Precisa ser "sourced", depois do lib.sh.

# Marca deixada por uma worktree recem-criada: a proxima sessao do Claude nela
# abre o app ja logado e apaga o arquivo.
OPEN_APP_MARKER=".agents/runtime/abrir-app-pendente"

# Encerra o `pnpm dev` que o start-dev.sh subiu em sessao propria (setsid). O
# stop-dev.sh depende do lsof para achar quem escuta nas portas; sem ele, parte
# dos processos fica no ar. So mata se o lider da sessao ainda esta na worktree.
stop_dev_session() {
  local dir="$1" pid
  pid="$(cat "$dir/.agents/runtime/dev.pid" 2>/dev/null || true)"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 0
  [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)" = "$dir" ] || return 0
  pkill -TERM -s "$pid" || return 0
  for _ in $(seq 1 40); do
    pgrep -s "$pid" >/dev/null || return 0
    sleep 0.25
  done
  pkill -KILL -s "$pid" || true
}
