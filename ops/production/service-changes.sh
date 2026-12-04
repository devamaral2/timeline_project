#!/usr/bin/env bash
# Decide, por servico, se uma release precisa de imagem nova ou pode reaproveitar a que ja roda.
#
# O deploy-release.sh faz `source` deste arquivo. Rodado direto (`bash service-changes.sh <servico> <base> <head>`
# dentro do checkout) imprime `build` ou `reuse`.
#
# A lista de entradas de cada imagem espelha o que o Dockerfile dela le: o proprio app mais os workspaces dos quais
# ele depende (o `turbo prune` leva o fecho de dependencias). service-changes.test.mjs compara esta tabela com os
# package.json e falha se um workspace de que um app depende ficar de fora, que seria uma imagem velha no ar.

# Tudo o que entra em todas as imagens: instalacao, compilacao e o carregador do 1Password.
SHARED_INPUTS=(
  package.json
  pnpm-lock.yaml
  pnpm-workspace.yaml
  turbo.json
  tsconfig.base.json
  .npmrc
  .dockerignore
  .env.example
  scripts/onepassword
)

declare -A SERVICE_INPUTS=(
  [api]="apps/api packages/contracts packages/sqlite packages/timeline"
  [auth]="apps/auth packages/contracts packages/sqlite"
  [mcp]="apps/mcp"
  [web]="apps/web packages/contracts packages/theme packages/timeline"
)

# service_needs_build <servico> <commit da imagem em uso> <commit novo>
# Retorna 0 (precisa construir) quando algum arquivo mudado entre os dois commits e entrada da imagem, ou quando nao ha
# como comparar (commit base ausente ou desconhecido): na duvida, constroi.
service_needs_build() {
  local service=$1 base=$2 head=$3 file path files
  local -a inputs
  read -r -a inputs <<<"${SERVICE_INPUTS[$service]:?servico desconhecido: $service}"
  [[ "$base" =~ ^[0-9a-f]{40}$ ]] || return 0
  git cat-file -e "$base^{commit}" 2>/dev/null || return 0
  files=$(git diff --name-only "$base" "$head" 2>/dev/null) || return 0
  while IFS= read -r file; do
    [[ -n "$file" ]] || continue
    for path in "${SHARED_INPUTS[@]}" "${inputs[@]}"; do
      if [[ "$file" == "$path" || "$file" == "$path"/* ]]; then return 0; fi
    done
  done <<<"$files"
  return 1
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
  if service_needs_build "${1:?uso: service-changes.sh <servico> <base> <head>}" "${2:?}" "${3:?}"; then
    echo build
  else
    echo reuse
  fi
fi
