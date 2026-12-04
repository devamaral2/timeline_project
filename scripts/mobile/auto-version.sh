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

warn() { echo "! auto-version: $*" >&2; }

extra=0
# Bump manual pendente: a linha "version" mexida e sem commit já é a base certa. Outra mudança no
# arquivo (script, dependência, name) não conta, senão a soma dos commits sumiria sem aviso.
diff_out="$(git diff -U0 HEAD -- "$pkg" 2>/dev/null)" || diff_out=""
if ! grep -Eq '^[+-][[:space:]]*"version"' <<<"$diff_out"; then
  # Sem histórico completo a contagem sai errada, e o APK repetiria a versão do arquivo.
  if [ "$(git rev-parse --is-shallow-repository 2>/dev/null || echo unknown)" != "false" ]; then
    warn "não há um histórico git completo aqui; a versão fica em ${current} sem os commits do app."
  elif base_commit="$(git log -1 --format=%H -G'^[[:space:]]*"version"' -- "$pkg" 2>/dev/null)" && [ -n "$base_commit" ]; then
    if count="$(git rev-list --count --no-merges "${base_commit}..HEAD" -- "${app_paths[@]}" 2>/dev/null)"; then
      extra="$count"
    else
      warn "git rev-list falhou; a versão fica em ${current} sem os commits do app."
    fi
  else
    warn "não achei o commit da versão de $pkg; a versão fica em ${current} sem os commits do app."
  fi
fi

echo "${major}.${minor}.$((patch + extra))"
