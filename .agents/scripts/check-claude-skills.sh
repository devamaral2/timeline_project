#!/usr/bin/env bash
# Regra do Git, não da skill: `.claude/skills` é artefato gerado por `pnpm skills sync`
# (ADR 0038) e não pode entrar versionado. O caminho pode ser diretório, arquivo ou link
# simbólico, e a regra vale para os três: um `-d` só via o diretório e deixava passar
# tanto um arquivo quanto um link. O conteúdo dele (links e manifesto) é o motor que
# confere, com `pnpm skills doctor --check`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

artifact=.claude/skills

# `-e` cobre diretório e arquivo; `-L` cobre o link, inclusive o quebrado.
if [[ ! -e "$artifact" && ! -L "$artifact" ]]; then
  exit 0
fi

if [[ -n "$(git ls-files -- "$artifact")" ]]; then
  echo "$artifact é gerado por pnpm skills sync: não versione esse caminho" >&2
  exit 1
fi

if ! git check-ignore -q "$artifact"; then
  echo "$artifact precisa continuar ignorado pelo Git (ver .gitignore)" >&2
  exit 1
fi
