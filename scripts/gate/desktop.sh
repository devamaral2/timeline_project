#!/usr/bin/env bash
# Compila e testa o apps/desktop (C++ e Qt). Com CMake e Qt 6 na maquina, roda direto; sem eles, num container com os
# pacotes do Linux Mint 22 (desktop.Dockerfile). Etapa `desktop` da bateria; ver docs/runbook/bateria-e-fila.md.
#
# Uso: bash scripts/gate/slot.sh --memory 6144 bash scripts/gate/desktop.sh [args do ctest]
#   --how   so diz como rodaria aqui: `maquina`, `container` ou `nada` (codigo de saida 1)
#
# Variaveis: BRAID_DESKTOP_JOBS (compiladores e testes ao mesmo tempo; padrao 4), BRAID_DESKTOP_MEMORY (limite do
# container; padrao 6g).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
APP="$ROOT/apps/desktop"
JOBS="${BRAID_DESKTOP_JOBS:-4}"

has() { command -v "$1" >/dev/null 2>&1; }

how=nada
if has cmake && { has qmake6 || has qtpaths6; }; then
  how=maquina
elif has docker && docker info >/dev/null 2>&1; then
  how=container
fi
if [ "${1:-}" = "--how" ]; then
  echo "$how"
  [ "$how" != nada ]
  exit
fi

case "$how" in
  maquina)
    CMAKE_BUILD_PARALLEL_LEVEL="$JOBS" exec "$APP/bin/test" -j "$JOBS" "$@"
    ;;
  nada)
    echo "Sem CMake e Qt 6 e sem Docker: nao ha como testar o apps/desktop aqui. No Linux Mint 22, apps/desktop/bin/setup-mint instala o que falta." >&2
    exit 1
    ;;
esac

# A etiqueta e o conteudo da receita: mudou um pacote, sai outra imagem; igual, a que ja existe serve a todas as worktrees.
recipe="$(cat "$HERE/desktop.Dockerfile" "$APP/bin/setup-mint" | sha256sum | cut -c1-12)"
image="braid/desktop-test:$recipe"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "Montando a imagem $image (so na primeira vez; uns 3 minutos)."
  docker build --quiet --tag "$image" --file "$HERE/desktop.Dockerfile" "$APP/bin"
fi

# O ponto de montagem do build precisa existir numa pasta montada so para leitura (o git a ignora).
cache="${XDG_CACHE_HOME:-$HOME/.cache}/braid/desktop-ccache"
mkdir -p "$APP/build" "$cache"

# As respostas das regras do web, que os testes do app desktop repetem (as mesmas do Android).
fixtures=apps/mobile/app/src/test/resources/fixtures

# O container fica fora do teto de memoria dos agentes, dai o limite proprio. O caminho /repo, igual em toda worktree, e o
# que faz o ccache valer entre elas. Sem rede: os testes usam servidores falsos.
name="braid-desktop-test-$$"
trap 'docker kill "$name" >/dev/null 2>&1 || true' INT TERM HUP
docker run --rm --init --name "$name" --network none --user "$(id -u):$(id -g)" \
  --memory "${BRAID_DESKTOP_MEMORY:-6g}" --memory-swap "${BRAID_DESKTOP_MEMORY:-6g}" --cpus "$JOBS" \
  --env HOME=/tmp/home --env CCACHE_DIR=/ccache --env CMAKE_CXX_COMPILER_LAUNCHER=ccache --env CMAKE_BUILD_PARALLEL_LEVEL="$JOBS" \
  --tmpfs /tmp:exec,mode=1777 --tmpfs /repo/apps/desktop/build:exec,mode=1777 --volume "$cache:/ccache" \
  --volume "$APP:/repo/apps/desktop:ro" --volume "$ROOT/packages/contracts:/repo/packages/contracts:ro" \
  --volume "$ROOT/$fixtures:/repo/$fixtures:ro" \
  "$image" bash -c 'mkdir -p "$HOME" && exec /repo/apps/desktop/bin/test "$@"' test -j "$JOBS" "$@" &
wait $!
