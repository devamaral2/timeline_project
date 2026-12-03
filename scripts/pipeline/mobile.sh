#!/usr/bin/env bash
# Passo do mobile no pipeline local: lint e testes, um depois do outro (dois gradle ao mesmo tempo no mesmo
# projeto disputam o lock e os daemons do Kotlin) e, se so alguns testes falharem, repete UMA vez as classes que
# falharam. Alguns testes dependem de tempo (ChatViewModelTest espera 2400 ms) e quebram com a maquina carregada
# pelo biome, pelo typecheck e pelos outros testes; sozinhos, passam. Uma falha que se repete continua falhando.
set -uo pipefail

# Roda na pasta de trabalho do chamador: o clone da origin/main, que nao tem este script.

pnpm --filter @repo/mobile run lint || exit 1

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
if pnpm --filter @repo/mobile run test 2>&1 | tee "$out"; then
  exit 0
fi

# "ChatViewModelTest > nome do teste FAILED": so as classes. Sem essas linhas a falha foi de build, nao de teste.
mapfile -t classes < <(grep -E ' > .* FAILED$' "$out" | sed -E 's/ > .*//' | sort -u)
[ "${#classes[@]}" -gt 0 ] || exit 1

args=()
for class in "${classes[@]}"; do args+=(--tests "*$class"); done
echo
echo "Repetindo uma vez, com a maquina mais livre: ${classes[*]}"
cd apps/mobile && ./gradlew testDebugUnitTest "${args[@]}"
