#!/usr/bin/env bash
# Fila das tarefas pesadas desta maquina (testes, typecheck, build e gradle), comum a todas as worktrees e agentes.
# Cada tarefa roda segurando uma vaga; sem vaga livre, espera a vez, na ordem de chegada. Ver docs/runbook/bateria-e-fila.md.
#
# Uso: bash scripts/gate/slot.sh [--quick] <comando> [args...]
#   --quick   tarefa curta (testes afetados, typecheck): vagas proprias, para nao esperar atras de um e2e
#
# Variaveis: BRAID_HEAVY_SLOTS e BRAID_QUICK_SLOTS (quantas vagas; padrao: calculado e 2), BRAID_SLOT_MIN_FREE_MB (memoria
# livre exigida para uma tarefa pesada comecar), BRAID_SLOT_MEMORY_WAIT (segundos esperando memoria antes de seguir assim
# mesmo; padrao 600). BRAID_SLOT_DIR e BRAID_MEMINFO existem para os testes.
set -uo pipefail

KIND=heavy
if [ "${1:-}" = "--quick" ]; then
  KIND=quick
  shift
fi
if [ "$#" -eq 0 ]; then
  echo "Uso: $0 [--quick] <comando> [args...]" >&2
  exit 2
fi

# Dentro de uma vaga ninguem pede outra (travaria esperando a si mesmo). O runner do GitHub so tem um job por maquina.
if [ -n "${BRAID_SLOT_HELD:-}" ] || [ -n "${GITHUB_ACTIONS:-}" ] || ! command -v flock >/dev/null 2>&1; then
  exec "$@"
fi

# O caminho nao depende do XDG_RUNTIME_DIR: um agente com o ambiente reduzido abriria uma fila so dele.
if [ -d "/run/user/$(id -u)" ]; then
  DIR="${BRAID_SLOT_DIR:-/run/user/$(id -u)/braid-slots}"
else
  DIR="${BRAID_SLOT_DIR:-/tmp/braid-slots-$(id -u)}"
fi
mkdir -p "$DIR"
MEMINFO="${BRAID_MEMINFO:-/proc/meminfo}"

meminfo_mb() { awk -v key="$1:" '$1 == key { print int($2 / 1024); found = 1 } END { if (!found) print 0 }' "$MEMINFO" 2>/dev/null || echo 0; }

# Cada tarefa pesada usa uns 4 nucleos e chega a uns 5 GB (e2e, gradle). Uma vaga a cada 4 nucleos e a cada 12 GB deixa
# lugar para as rapidas, os agentes em si, os servidores de dev e o que a pessoa esta usando.
default_heavy_slots() {
  local cores memory slots
  cores="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"
  memory="$(meminfo_mb MemTotal)"
  slots=$((cores / 4))
  [ "$memory" -gt 0 ] && [ $((memory / 12288)) -lt "$slots" ] && slots=$((memory / 12288))
  [ "$slots" -ge 1 ] || slots=1
  echo "$slots"
}

if [ "$KIND" = quick ]; then
  SLOTS="${BRAID_QUICK_SLOTS:-2}"
else
  SLOTS="${BRAID_HEAVY_SLOTS:-$(default_heavy_slots)}"
fi
MEMORY_WAIT="${BRAID_SLOT_MEMORY_WAIT:-600}"
MIN_FREE_MB="${BRAID_SLOT_MIN_FREE_MB:-6144}"

say() { echo "[fila] $*" >&2; }

# Sem MemAvailable (outro sistema) a memoria nao segura ninguem.
enough_memory() {
  local free
  [ "$KIND" = heavy ] || return 0
  free="$(meminfo_mb MemAvailable)"
  [ "$free" -eq 0 ] || [ "$free" -ge "$MIN_FREE_MB" ]
}

# fd 8: a vez na fila. So quem a segura procura vaga, entao quem chegou antes entra antes.
# fd 9: a vaga. O nucleo a solta quando este processo termina, mesmo morto a forca.
acquire() {
  local started=$SECONDS next_notice=0 waited i
  exec 8>"$DIR/$KIND.queue"
  if ! flock -n 8; then
    say "outras tarefas na frente; aguardando a vez."
    flock 8
  fi
  while :; do
    waited=$((SECONDS - started))
    if enough_memory || [ "$waited" -ge "$MEMORY_WAIT" ]; then
      for ((i = 1; i <= SLOTS; i++)); do
        exec 9>"$DIR/$KIND.$i"
        if flock -n 9; then
          exec 8>&-
          [ "$waited" -lt 2 ] || say "vaga obtida depois de ${waited}s."
          return
        fi
        exec 9>&-
      done
      [ "$waited" -lt "$next_notice" ] || say "as $SLOTS vagas estao ocupadas; aguardando (${waited}s)."
    else
      [ "$waited" -lt "$next_notice" ] || say "pouca memoria livre ($(meminfo_mb MemAvailable) MB de $MIN_FREE_MB MB); aguardando (${waited}s)."
    fi
    [ "$waited" -lt "$next_notice" ] || next_notice=$((waited + 60))
    sleep 1
  done
}

acquire
export BRAID_SLOT_HELD=1

# O comando nao herda a vaga: um daemon que ele deixe para tras a seguraria para sempre.
"$@" 9>&- <&0 &
child=$!
# Em segundo plano o bash faz o filho ignorar o SIGINT, entao o Ctrl-C vira SIGTERM.
trap 'kill -TERM "$child" 2>/dev/null' INT TERM HUP
wait "$child"
status=$?
# O `wait` volta quando um sinal chega; a vaga so pode ser solta depois que o comando terminou.
while kill -0 "$child" 2>/dev/null; do
  wait "$child"
  status=$?
done
exit "$status"
