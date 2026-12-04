#!/usr/bin/env bash
# Imprime a versão base (X.Y.Z) do próximo APK, sem editar arquivo nenhum.
#
# A base de apps/mobile/package.json só muda num release manual (`--bump`) e fica sem commit até
# alguém commitar. O release automático (scripts/worktree/android-release.mjs) roda sem `--bump`
# num clone descartável, então, sozinha, a base nunca andava: todo APK saía como `0.1.13-<data>`.
#
# Aqui o patch ganha um acréscimo: quantos commits mexeram no app (mesmos caminhos do release
# automático) desde o último commit que alterou a linha "version" de package.json. Um release
# manual commitado zera a contagem, porque a base nova passa a ser a do arquivo.
#
# Uso: scripts/mobile/auto-version.sh   (da raiz do repositório)
set -euo pipefail

pkg=apps/mobile/package.json
# Mantenha igual a APP_PATHS de scripts/worktree/android-release.mjs.
app_paths=(apps/mobile packages/contracts packages/theme packages/timeline)

current="$(grep -m1 '"version"' "$pkg" | sed -E 's/.*"version": *"([^"]+)".*/\1/')"
if ! [[ "$current" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  echo "$current"
  exit 0
fi
major="${BASH_REMATCH[1]}" minor="${BASH_REMATCH[2]}" patch="${BASH_REMATCH[3]}"

extra=0
# Com a versão do arquivo mexida e sem commit (bump manual pendente), ela já é a base certa.
if git diff --quiet HEAD -- "$pkg" 2>/dev/null; then
  base_commit="$(git log -1 --format=%H -G'^[[:space:]]*"version"' -- "$pkg" 2>/dev/null || true)"
  if [ -n "$base_commit" ]; then
    extra="$(git rev-list --count --no-merges "${base_commit}..HEAD" -- "${app_paths[@]}" 2>/dev/null || echo 0)"
  fi
fi

echo "${major}.${minor}.$((patch + extra))"
