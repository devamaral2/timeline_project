#!/usr/bin/env bash
# Entrada do pipeline local: garante uma execucao por vez nesta maquina (flock) e chama o run.mjs.
# Uma execucao ja em andamento nao e erro para o timer (--if-changed): sai em silencio.
#
# Uso: bash scripts/pipeline/run.sh [opcoes do run.mjs]   (ou: pnpm pipeline [opcoes])
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCK="${XDG_RUNTIME_DIR:-/tmp}/braid-pipeline.lock"

status=0
flock -n -E 75 "$LOCK" node "$SCRIPT_DIR/run.mjs" "$@" || status=$?
if [ "$status" -eq 75 ]; then
  case " $* " in
    *" --if-changed "*) exit 0 ;;
    *) echo "Ja ha um pipeline rodando nesta maquina ($LOCK)." >&2; exit 1 ;;
  esac
fi
exit "$status"
