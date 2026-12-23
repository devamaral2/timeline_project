#!/usr/bin/env bash
# Teto de memoria para os agentes que o T3 Code abre, todos somados, com tudo o que eles iniciam (testes, gradle, dev
# servers). Passando do teto, o nucleo encerra o maior processo de dentro do grupo, em geral um teste: a tarefa falha com
# erro, e o resto do computador segue respondendo. E a rede de seguranca; quem evita chegar la e a fila (slot.sh).
#
# Uso: bash scripts/gate/agents-limit.sh install | uninstall | status   (ou: pnpm agents:limit <comando>)
#
# Uma vez por maquina, com systemd. Vale na hora, tambem para os agentes ja abertos.
# Variavel: BRAID_AGENTS_MEMORY (padrao 66%, uns 26 GB de 40), porcentagem da memoria ou tamanho (`24G`).
#
# O T3 Code poe cada agente num `t3code-<provider>-<id>.scope` dentro de `app-t3code-agents.slice`, e nesse slice ja define
# um teto: a memoria total menos 4 GB, que nao deixa lugar para o navegador e o resto. Ele o regrava sempre que abre, entao
# o nosso vai no slice pai (`app-t3code.slice`), onde ele so define pesos: dos dois, vale o menor.
set -euo pipefail

UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
SLICE="app-t3code.slice"
NAME="braid-limite.conf"
MEMORY="${BRAID_AGENTS_MEMORY:-66%}"

case "${1:-}" in
  install)
    mkdir -p "$UNITS/$SLICE.d" "$UNITS/t3code-.scope.d"
    cat > "$UNITS/$SLICE.d/$NAME" <<EOT
# Gerado por scripts/gate/agents-limit.sh do Braid.
[Slice]
MemoryMax=$MEMORY
# Trocar com o disco travaria a maquina antes de o teto agir.
MemorySwapMax=0
EOT
    cat > "$UNITS/t3code-.scope.d/$NAME" <<EOT
# Gerado por scripts/gate/agents-limit.sh do Braid.
[Scope]
# O padrao do T3 Code e \`stop\`: um teste morto por falta de memoria encerraria a conversa inteira.
OOMPolicy=continue
EOT
    systemctl --user daemon-reload
    echo "Teto de $MEMORY para os agentes do T3 Code."
    ;;
  uninstall)
    for dir in "$SLICE.d" t3code-.scope.d; do
      rm -f "${UNITS:?}/${dir:?}/${NAME:?}"
      rmdir "$UNITS/$dir" 2>/dev/null || true
    done
    systemctl --user daemon-reload
    echo "Teto removido; fica so o do T3 Code."
    ;;
  status)
    if [ ! -f "$UNITS/$SLICE.d/$NAME" ]; then
      echo "Sem teto instalado (pnpm agents:limit install)."
      exit 1
    fi
    systemctl --user show "$SLICE" -p MemoryMax -p MemoryCurrent -p MemoryPeak |
      awk -F= '{ printf "%s: %.1f GB\n", $1, $2 / 1024 / 1024 / 1024 }'
    ;;
  *)
    echo "Uso: $0 install | uninstall | status" >&2
    exit 2
    ;;
esac
