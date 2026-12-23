#!/usr/bin/env bash
# Passo do mobile no pipeline local: lint e testes, um depois do outro (dois gradle ao mesmo tempo no mesmo
# projeto disputam o lock e os daemons do Kotlin) e, se so alguns testes falharem, repete UMA vez as classes que
# falharam. Alguns testes dependem de tempo (ChatViewModelTest espera 2400 ms) e quebram com a maquina carregada
# pelo biome, pelo typecheck e pelos outros testes; sozinhos, passam. Uma falha que se repete continua falhando.
set -uo pipefail

# Roda na pasta de trabalho do chamador: o clone da origin/main, que nao tem este script.

# O clone pula de commit em commit e o cache incremental do Kotlin as vezes fica velho: o gradle acusa
# "Unresolved reference" em arquivos que existem. Uma falha de COMPILACAO do Kotlin limpa o build e repete UMA vez;
# se o codigo estiver quebrado de verdade, a segunda tentativa falha igual.
# Uso: gradle_step <arquivo-de-saida> <comando...>
gradle_step() {
  local log="$1"
  shift
  "$@" 2>&1 | tee "$log" && return 0
  grep -qE 'Task :[^ ]*compile[A-Za-z]*Kotlin FAILED' "$log" || return 1
  echo
  echo "Falha de compilacao do Kotlin: pode ser cache incremental velho do clone. Limpando o build e repetindo uma vez."
  (cd apps/mobile && ./gradlew clean) || return 1
  "$@" 2>&1 | tee "$log"
}

out="$(mktemp)"
SLOT="$(cd "$(dirname "$0")/../gate" && pwd)/slot.sh"
trap 'rm -f "$out"' EXIT

# Lista cada classe de teste que o gradle registrou (o gradle em si so imprime as falhas).
summary() {
  local reused=()
  grep -q 'testDebugUnitTest UP-TO-DATE' "$out" && reused=(--reaproveitado)
  node "$(dirname "$0")/mobile-summary.mjs" apps/mobile/app/build/test-results/testDebugUnitTest "${reused[@]}"
}

gradle_step "$out" pnpm --filter @repo/mobile run lint || exit 1
if gradle_step "$out" pnpm --filter @repo/mobile run test; then
  summary
  exit 0
fi
summary

# "ChatViewModelTest > nome do teste FAILED": so as classes. Sem essas linhas a falha foi de build, nao de teste.
mapfile -t classes < <(grep -E ' > .* FAILED$' "$out" | sed -E 's/ > .*//' | sort -u)
[ "${#classes[@]}" -gt 0 ] || exit 1

args=()
for class in "${classes[@]}"; do args+=(--tests "*$class"); done
echo
echo "Repetindo uma vez, com a maquina mais livre: ${classes[*]}"
(cd apps/mobile && bash "$SLOT" ./gradlew testDebugUnitTest "${args[@]}")
retry_status=$?
echo
echo "Depois da repeticao (so as classes repetidas):"
node "$(dirname "$0")/mobile-summary.mjs" apps/mobile/app/build/test-results/testDebugUnitTest
if [ "$retry_status" -ne 0 ]; then
  echo "A repeticao tambem falhou."
  exit "$retry_status"
fi
