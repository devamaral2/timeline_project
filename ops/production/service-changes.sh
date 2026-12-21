#!/usr/bin/env bash
# Decide, por servico, se uma release precisa de imagem nova ou pode reaproveitar a que ja roda.
#
# O deploy-release.sh faz `source` deste arquivo. Rodado direto (`bash service-changes.sh <servico> <base> <head>`
# dentro do checkout) imprime `build` ou `reuse`.
#
# A lista de entradas de cada imagem espelha o que o Dockerfile dela le: o proprio app mais os workspaces dos quais
# ele depende (o `turbo prune` leva o fecho de dependencias). service-changes.test.mjs compara esta tabela com os
# package.json e falha se um workspace de que um app depende ficar de fora, que seria uma imagem velha no ar.

# Tudo o que entra em todas as imagens: instalacao e compilacao.
SHARED_INPUTS=(
  package.json
  pnpm-lock.yaml
  pnpm-workspace.yaml
  turbo.json
  tsconfig.base.json
  .npmrc
  .dockerignore
)

# O carregador do 1Password e o contrato de variaveis: entram nas imagens da API e do auth. O web, o MCP e o computador nao os
# levam; o controlador dos computadores tambem nao tem segredo proprio.
LOADER_INPUTS=".env.example scripts/onepassword"

declare -A SERVICE_INPUTS=(
  # A imagem da API leva o worker e o passo de migrations (ADR 0058): os tres containers do pod da API usam a mesma.
  [api]="apps/api apps/worker packages/agent-files packages/agents packages/claude-code packages/connections packages/contracts packages/domain packages/normalization packages/routing packages/runtime packages/sanitizer packages/sqlite packages/timeline packages/vault packages/voice scripts/db $LOADER_INPUTS"
  [auth]="apps/auth packages/contracts packages/normalization packages/runtime packages/sqlite $LOADER_INPUTS"
  # O MCP confere o token por execucao do auth e fala com a API pelo auth (a imagem leva o dist do runtime).
  [mcp]="apps/mcp packages/contracts packages/normalization packages/runtime"
  [web]="apps/web packages/contracts packages/normalization packages/theme packages/timeline"
  # O computador de cada pessoa e o controlador que o cria (#444). O `.dockerignore`, o lockfile e o resto do comum valem para os
  # dois: na duvida, constroi, e a imagem nova chega a todos os computadores.
  [agent-box]="apps/agent-box packages/normalization packages/runtime"
  [box-controller]="apps/box-controller packages/normalization packages/runtime"
)

# service_needs_build <servico> <commit da imagem em uso> <commit novo>
# Retorna 0 (precisa construir) quando algum arquivo mudado entre os dois commits e entrada da imagem, ou quando nao ha
# como comparar (commit base ausente ou desconhecido): na duvida, constroi.
service_needs_build() {
  local service=$1 base=$2 head=$3 file path list changed=1
  local -a inputs
  read -r -a inputs <<<"${SERVICE_INPUTS[$service]:?servico desconhecido: $service}"
  [[ "$base" =~ ^[0-9a-f]{40}$ ]] || return 0
  git cat-file -e "$base^{commit}" 2>/dev/null || return 0
  # -z: nomes sem as aspas e escapes do core.quotePath (acentos). --no-renames: um arquivo movido para fora do servico
  # aparece com a origem, que e o que sai da imagem. A saida vai para um arquivo porque a substituicao de comando do
  # Bash nao guarda NUL, e assim o erro do git continua visivel (na duvida, constroi).
  list=$(mktemp)
  if ! git diff --name-only --no-renames -z "$base" "$head" >"$list" 2>/dev/null; then
    rm -f "$list"
    return 0
  fi
  while IFS= read -r -d '' file; do
    for path in "${SHARED_INPUTS[@]}" "${inputs[@]}"; do
      if [[ "$file" == "$path" || "$file" == "$path"/* ]]; then changed=0; break 2; fi
    done
  done <"$list"
  rm -f "$list"
  return "$changed"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
  if service_needs_build "${1:?uso: service-changes.sh <servico> <base> <head>}" "${2:?}" "${3:?}"; then
    echo build
  else
    echo reuse
  fi
fi
