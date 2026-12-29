#!/usr/bin/env bash
# Dois tetos de memoria: o dos agentes que o T3 Code abre, todos somados, com tudo o que eles iniciam (testes, gradle), e o
# dos servidores de dev de todas as worktrees (`braid-dev.slice`, onde o start-dev.sh os poe). Juntos deixam uns 20% da
# memoria para o navegador e o resto. Passando do teto, o nucleo encerra o maior processo de dentro do grupo, em geral um teste: a tarefa falha com
# erro, e o resto do computador segue respondendo. E a rede de seguranca; quem evita chegar la e a fila (slot.sh).
#
# Uso: bash scripts/gate/agents-limit.sh install | uninstall | status   (ou: pnpm agents:limit <comando>)
#
# Uma vez por maquina, com systemd. Vale na hora, tambem para os agentes ja abertos.
# Variaveis: BRAID_AGENTS_MEMORY (padrao 55%, uns 21 GB de 39) e BRAID_DEV_SLICE_MEMORY (padrao 25%, uns 10 GB, 5 ou 6
# apps), porcentagem da memoria ou tamanho (`24G`).
#
# O T3 Code poe cada agente num `t3code-<provider>-<id>.scope` dentro de `app-t3code-agents.slice`, e nesse slice ja define
# um teto: a memoria total menos 4 GB, que nao deixa lugar para o navegador e o resto. Ele o regrava sempre que abre, entao
# o nosso vai no slice pai (`app-t3code.slice`), onde ele so define pesos: dos dois, vale o menor.
set -euo pipefail

UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
SLICE="app-t3code.slice"
NAME="braid-limite.conf"
DEV_SLICE="braid-dev.slice"
MEMORY="${BRAID_AGENTS_MEMORY:-55%}"
DEV_MEMORY="${BRAID_DEV_SLICE_MEMORY:-25%}"

slice_limit() {
  mkdir -p "$UNITS/$1.d"
  cat > "$UNITS/$1.d/$NAME" <<EOT
# Gerado por scripts/gate/agents-limit.sh do Braid.
[Slice]
MemoryMax=$2
# Trocar com o disco travaria a maquina antes de o teto agir.
MemorySwapMax=0
EOT
}

case "${1:-}" in
  install)
    slice_limit "$SLICE" "$MEMORY"
    slice_limit "$DEV_SLICE" "$DEV_MEMORY"
    mkdir -p "$UNITS/t3code-.scope.d"
    cat > "$UNITS/t3code-.scope.d/$NAME" <<EOT
# Gerado por scripts/gate/agents-limit.sh do Braid.
[Scope]
# O padrao do T3 Code e \`stop\`: um teste morto por falta de memoria encerraria a conversa inteira.
OOMPolicy=continue
EOT
    systemctl --user daemon-reload
    echo "Teto de $MEMORY para os agentes do T3 Code e de $DEV_MEMORY para os servidores de dev."
    ;;
  uninstall)
    for dir in "$SLICE.d" "$DEV_SLICE.d" t3code-.scope.d; do
      rm -f "${UNITS:?}/${dir:?}/${NAME:?}"
      rmdir "$UNITS/$dir" 2>/dev/null || true
    done
    systemctl --user daemon-reload
    echo "Tetos removidos; fica so o do T3 Code."
    ;;
  status)
    if [ ! -f "$UNITS/$SLICE.d/$NAME" ]; then
      echo "Sem teto instalado (pnpm agents:limit install)."
      exit 1
    fi
    for slice in "$SLICE" "$DEV_SLICE"; do
      echo "$slice"
      # Sem nenhum servidor no ar o slice nao existe, e o systemd responde `[not set]` ou `infinity`.
      systemctl --user show "$slice" -p MemoryMax -p MemoryCurrent -p MemoryPeak |
        awk -F= '$2 ~ /^[0-9]+$/ && $2 < 1e15 { printf "  %s: %.1f GB\n", $1, $2 / 1024 / 1024 / 1024 }'
    done
    ;;
  *)
    echo "Uso: $0 install | uninstall | status" >&2
    exit 2
    ;;
esac
