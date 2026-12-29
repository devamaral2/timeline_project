#!/usr/bin/env bash
# Roda o `pnpm dev` desta worktree e o para depois de um tempo sem ninguem usar o app: um servidor esquecido segura de 1,4
# a 2 GB. Quem chama e o start-dev.sh; `pnpm app:open` sobe tudo de novo.
#
# Uso: bash scripts/worktree/run-dev.sh <porta...>   (as portas por onde se usa o app: a do web e a do auth)
# Variaveis: BRAID_DEV_IDLE_MIN (minutos sem conexao ate parar; padrao 30, 0 desliga). BRAID_DEV_IDLE_S e BRAID_DEV_POLL_S
# existem para os testes.
set -uo pipefail

IDLE_S="${BRAID_DEV_IDLE_S:-$((${BRAID_DEV_IDLE_MIN:-30} * 60))}"
# Menos que os 60 s em que o nucleo ainda lista uma conexao encerrada: assim um `curl` entre duas olhadas tambem conta.
POLL_S="${BRAID_DEV_POLL_S:-20}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

filter=""
for port in "$@"; do filter+="${filter:+ or }sport = :$port or dport = :$port"; done

# Aba aberta conta como uso: o Next mantem uma conexao com ela. Sem o `ss`, supoe que ha alguem usando.
in_use() {
  local connections
  connections="$(ss -Htan "( $filter )" 2>/dev/null)" || return 0
  grep -qv '^LISTEN' <<< "$connections" && [ -n "$connections" ]
}

pnpm dev &
app=$!
trap 'kill -TERM "$app" 2>/dev/null' INT TERM HUP

last_use=$SECONDS
while kill -0 "$app" 2>/dev/null; do
  sleep "$POLL_S" &
  pause=$!
  wait -n "$app" "$pause" 2>/dev/null
  kill "$pause" 2>/dev/null
  [ "$IDLE_S" -gt 0 ] || continue
  if in_use; then
    last_use=$SECONDS
  elif [ $((SECONDS - last_use)) -ge "$IDLE_S" ]; then
    echo "Ninguem usou o app em $((IDLE_S / 60)) min: parando para liberar memoria. Para voltar: pnpm app:open"
    bash "$SCRIPT_DIR/stop-dev.sh"
    kill -TERM "$app" 2>/dev/null
    break
  fi
done
wait "$app"
