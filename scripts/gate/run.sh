#!/usr/bin/env bash
# Entrada da bateria: uma por vez em cada worktree (flock) e chama o gate.mjs. Baterias de worktrees diferentes rodam
# juntas e dividem a fila da maquina (slot.sh), etapa por etapa.
#
# Uso: bash scripts/gate/run.sh [--check | --fresh]   (ou: pnpm gate [opcoes])
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
case " $* " in
  *" --check "*) ;;
  *)
    if command -v flock >/dev/null 2>&1; then
      # O node herda o fd e segura a trava ele mesmo: sem processo no meio, quem encerra a bateria a encerra de fato.
      exec 9>"$(git rev-parse --absolute-git-dir)/braid-gate.lock"
      if ! flock -n 9; then
        echo "Ja ha uma bateria rodando nesta worktree. Espere ela terminar; nao inicie outra." >&2
        exit 1
      fi
    fi
    ;;
esac
exec node "$SCRIPT_DIR/gate.mjs" "$@"
