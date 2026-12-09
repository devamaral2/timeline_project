#!/usr/bin/env bash
# Materializa o que a distribuicao declara e confere. Os links do Claude e o `skills` do
# `.pi/settings.json` sao artefatos gerados (fora do Git), entao um checkout limpo chega sem eles;
# materializar antes de checar e o que permite o gate falhar so por incoerencia real.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

pnpm run --silent skills sync >/dev/null
pnpm run --silent skills doctor --check
