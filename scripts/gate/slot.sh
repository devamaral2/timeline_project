#!/usr/bin/env bash
# Fila das tarefas pesadas desta maquina (testes, typecheck, build e gradle), comum a todas as worktrees e agentes.
# Cada tarefa roda segurando uma vaga e reservando a memoria que costuma usar; sem vaga ou sem memoria, espera a vez, na
# ordem de chegada. Ver docs/runbook/bateria-e-fila.md.
#
# Uso: bash scripts/gate/slot.sh [--quick] [--slots N] [--memory MB] <comando> [args...]
#   --quick       tarefa curta (testes afetados, typecheck): vagas proprias e sem esperar memoria, so a reserva
#   --slots N     vagas que a tarefa ocupa (padrao 1; o e2e ocupa 2, porque usa uns 8 nucleos)
#   --memory MB   memoria que a tarefa costuma usar no pico (padrao 4096; rapida, 1536)
#
# Variaveis: BRAID_HEAVY_SLOTS e BRAID_QUICK_SLOTS (quantas vagas; padrao: calculado e 2), BRAID_SLOT_MIN_FREE_MB (memoria
# que precisa sobrar com a tarefa pesada no pico; padrao 3072), BRAID_SLOT_MEMORY_WAIT (segundos esperando memoria; depois
# disso a tarefa comeca se nenhuma outra pesada estiver rodando; padrao 600). BRAID_SLOT_DIR, BRAID_MEMINFO e BRAID_CGROUP
# existem para os testes.
set -uo pipefail

KIND=heavy
WEIGHT=1
NEED_MB=""
while :; do
  case "${1:-}" in
    --quick) KIND=quick; shift ;;
    --slots) WEIGHT="${2:-}"; shift 2 || break ;;
    --memory) NEED_MB="${2:-}"; shift 2 || break ;;
    *) break ;;
  esac
done
: "${NEED_MB:=$([ "$KIND" = quick ] && echo 1536 || echo 4096)}"
if [ "$#" -eq 0 ] || ! [[ "$WEIGHT" =~ ^[1-9][0-9]*$ && "$NEED_MB" =~ ^[0-9]+$ ]]; then
  echo "Uso: $0 [--quick] [--slots N] [--memory MB] <comando> [args...]" >&2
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
# Um arquivo por tarefa rodando, com o nome do PID: `<tipo> <MB> <inicio do processo>`.
RESERVED="$DIR/memory"
mkdir -p "$RESERVED"
MEMINFO="${BRAID_MEMINFO:-/proc/meminfo}"
CGROUP="${BRAID_CGROUP:-/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup 2>/dev/null)}"

meminfo_mb() { awk -v key="$1:" '$1 == key { print int($2 / 1024); found = 1 } END { if (!found) print 0 }' "$MEMINFO" 2>/dev/null || echo 0; }

# Cada tarefa pesada usa uns 4 nucleos. Uma vaga a cada 4 nucleos e a cada 12 GB deixa lugar para as rapidas, os agentes
# em si, os servidores de dev e o que a pessoa esta usando.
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
[ "$WEIGHT" -le "$SLOTS" ] || WEIGHT="$SLOTS"
MEMORY_WAIT="${BRAID_SLOT_MEMORY_WAIT:-600}"
MIN_FREE_MB="${BRAID_SLOT_MIN_FREE_MB:-3072}"

say() { echo "[fila] $*" >&2; }

# O inicio do processo, para um PID reaproveitado nao passar por uma tarefa que ja morreu.
started_at() { sed 's/^.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f20; }

# O que cabe na maquina e em cada teto de cgroup acima deste processo (o dos agentes, `agents-limit.sh`): vale o menor.
# Vazio quando o sistema nao informa, e ai a memoria nao segura ninguem.
room_mb() {
  local room dir="$CGROUP" max here
  room="$(meminfo_mb MemAvailable)"
  [ "$room" -gt 0 ] || return 0
  while [ -r "$dir/memory.stat" ]; do
    max="$(cat "$dir/memory.max" 2>/dev/null)"
    if [[ "$max" =~ ^[0-9]+$ ]]; then
      # O cache de arquivos nao conta: o nucleo o devolve quando falta memoria.
      here="$(awk -v max="$max" '/^(anon|shmem|slab_unreclaimable|kernel_stack|pagetables) / { used += $2 } END { print int((max - used) / 1048576) }' "$dir/memory.stat")"
      [ "$here" -ge "$room" ] || room="$here"
    fi
    dir="$(dirname "$dir")"
  done
  echo "$room"
}

# Apaga as reservas de quem ja morreu e soma o que as outras tarefas ainda vao usar: o reservado menos o que os processos
# delas ja ocupam. O que elas usam fora da propria arvore (Docker, daemon do Gradle) nao aparece: a reserva conta inteira.
pending_mb() {
  local file pid kind mb since list=""
  for file in "$RESERVED"/*; do
    [ -f "$file" ] || continue
    pid="${file##*/}"
    read -r kind mb since < "$file" || true
    if [ -z "${since:-}" ] || [ "$(started_at "$pid")" != "$since" ]; then
      rm -f "$file"
    else
      list+="$pid:$mb "
    fi
  done
  [ -n "$list" ] || { echo 0; return; }
  cat /proc/[0-9]*/status 2>/dev/null | awk -v list="$list" '
    BEGIN { n = split(list, items, " "); for (i = 1; i <= n; i++) { split(items[i], part, ":"); reserved[part[1]] = part[2] } }
    $1 == "Pid:" { pid = $2 }
    $1 == "PPid:" { parent[pid] = $2 }
    $1 == "RssAnon:" { anon[pid] = $2 / 1024 }
    END {
      for (pid in anon) for (up = pid; up > 1; up = parent[up]) if (up in reserved) { used[up] += anon[pid]; break }
      for (root in reserved) if (reserved[root] > used[root]) total += reserved[root] - used[root]
      print int(total)
    }'
}

heavy_running() { grep -qs '^heavy ' "$RESERVED"/*; }

# Preenche FREE_MB com o que sobra para uma tarefa nova. Vencido o prazo, a que esta sozinha comeca assim mesmo.
enough_memory() {
  local room
  [ "$KIND" = heavy ] || return 0
  room="$(room_mb)"
  [ -n "$room" ] || return 0
  FREE_MB=$((room - $(pending_mb)))
  [ $((FREE_MB - NEED_MB)) -ge "$MIN_FREE_MB" ] || { [ "$1" -ge "$MEMORY_WAIT" ] && ! heavy_running; }
}

HELD=()
release_slots() {
  local fd
  for fd in "${HELD[@]}"; do exec {fd}>&-; done
  HELD=()
}
take_slots() {
  local i fd
  for ((i = 1; i <= SLOTS; i++)); do
    exec {fd}>"$DIR/$KIND.$i"
    if flock -n "$fd"; then
      HELD+=("$fd")
      [ "${#HELD[@]}" -lt "$WEIGHT" ] || return 0
    else
      exec {fd}>&-
    fi
  done
  release_slots
  return 1
}

# fd 8: a vez na fila. So quem a segura procura vaga, entao quem chegou antes entra antes.
# fd 7: a conta da memoria, uma por vez entre pesadas e rapidas, para duas tarefas nao contarem com a mesma memoria livre.
# HELD: as vagas. O nucleo as solta quando este processo termina, mesmo morto a forca.
acquire() {
  local started=$SECONDS next_notice=0 waited reason
  exec 8>"$DIR/$KIND.queue"
  if ! flock -n 8; then
    say "outras tarefas na frente; aguardando a vez."
    flock 8
  fi
  while :; do
    waited=$((SECONDS - started))
    exec 7>"$DIR/memory.lock"
    flock 7
    if ! enough_memory "$waited"; then
      reason="pouca memoria livre ($FREE_MB MB; a tarefa pede $NEED_MB MB e precisam sobrar $MIN_FREE_MB MB)"
    elif take_slots; then
      echo "$KIND $NEED_MB $(started_at $$)" > "$RESERVED/$$"
      exec 7>&- 8>&-
      [ "$waited" -lt 2 ] || say "vaga obtida depois de ${waited}s."
      return
    else
      reason="as $SLOTS vagas estao ocupadas"
      [ "$WEIGHT" -eq 1 ] || reason="faltam vagas (a tarefa ocupa $WEIGHT de $SLOTS)"
    fi
    exec 7>&-
    if [ "$waited" -ge "$next_notice" ]; then
      say "$reason; aguardando (${waited}s)."
      next_notice=$((waited + 60))
    fi
    sleep 1
  done
}

acquire
export BRAID_SLOT_HELD=1

# O comando nao herda as vagas: um daemon que ele deixe para tras as seguraria para sempre.
(
  release_slots
  exec "$@"
) <&0 &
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
rm -f "$RESERVED/$$"
exit "$status"
