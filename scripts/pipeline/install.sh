#!/usr/bin/env bash
# Instala o servico de usuario do systemd que roda o pipeline local (run.sh --if-changed) e o timer que o
# chama a cada 2 minutos. Uma vez por maquina, sem sudo.
#
# O timer FAZ DEPLOY EM PRODUCAO sozinho quando a origin/main muda e os testes passam. Por isso o padrao e
# instalar os dois arquivos sem ligar nada; so `--ativar` liga o timer.
#
# O relato do deploy tem acesso proprio ao 1Password, em ~/.config/braid-pipeline/op.env (chmod 600): o par
# PIPELINE_OP_SERVICE_ACCOUNT_TOKEN e PIPELINE_OP_ENVIRONMENT_ID de pipeline_prod. Trocar o arquivo nao pede reinstalar.
#
# Uso: bash scripts/pipeline/install.sh [--ativar | --uninstall]
# Log: journalctl --user -u braid-pipeline
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../worktree/lib.sh
source "$SCRIPT_DIR/../worktree/lib.sh"

NAME=braid-pipeline
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

case "${1:-}" in
  --uninstall)
    systemctl --user disable --now "$NAME.timer" 2>/dev/null || true
    rm -f "$UNIT_DIR/$NAME.service" "$UNIT_DIR/$NAME.timer"
    systemctl --user daemon-reload
    echo "Timer e servico $NAME removidos."
    exit 0
    ;;
  "" | --ativar) ;;
  *)
    echo "Uso: $0 [--ativar | --uninstall]" >&2
    exit 1
    ;;
esac

cd "$SCRIPT_DIR"
MAIN_ROOT="$(main_worktree_root)"
# O servico roda o run.sh do CLONE do pipeline (sempre a origin/main), nunca o da pasta de trabalho: o que estiver
# checado na principal, quebrado ou nao, nao decide o que vai para producao. A principal so empresta o .git (estado,
# URL do origin), o release.env do app e a pasta da extensao; o servico a recebe em BRAID_MAIN_ROOT.
CLONE="${BRAID_PIPELINE_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/braid/pipeline}"
RUN="$CLONE/scripts/pipeline/run.sh"
if [ ! -f "$RUN" ]; then
  # Sem o pipeline no clone ainda: cria/atualiza uma vez. Com ele la, quem o atualiza e cada execucao (run.mjs),
  # e mexer agora poderia atropelar uma execucao em andamento.
  url="$(git -C "$MAIN_ROOT" remote get-url origin)"
  if [ ! -d "$CLONE/.git" ]; then
    mkdir -p "$(dirname "$CLONE")"
    git clone --quiet --no-checkout "$url" "$CLONE"
  fi
  git -C "$CLONE" fetch --quiet origin main
  git -C "$CLONE" checkout --quiet --force --detach FETCH_HEAD
fi
if [ ! -f "$RUN" ]; then
  echo "A origin/main ainda nao tem scripts/pipeline/run.sh; faca o merge do pipeline e rode de novo." >&2
  exit 1
fi

# O servico nao herda o PATH do terminal: grava as pastas das ferramentas de hoje. rclone e java so
# importam para publicar o APK e rodar os testes do mobile; os outros sao obrigatorios.
SERVICE_PATH=""
for tool in node git bash pnpm ssh flock rclone java; do
  if location="$(command -v "$tool")"; then
    SERVICE_PATH+="$(dirname "$location"):"
  elif [ "$tool" != rclone ] && [ "$tool" != java ]; then
    echo "$tool nao encontrado no PATH." >&2
    exit 1
  fi
done
SERVICE_PATH+="$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin"

mkdir -p "$UNIT_DIR"
cat >"$UNIT_DIR/$NAME.service" <<EOT
[Unit]
Description=Testa a origin/main, publica o app e faz o deploy na VPS (timeline)

[Service]
Type=oneshot
WorkingDirectory=$MAIN_ROOT
Environment="PATH=${SERVICE_PATH%:}"
Environment="BRAID_MAIN_ROOT=$MAIN_ROOT"
Environment="BRAID_PIPELINE_DIR=$CLONE"
# Opcional: PIPELINE_OP_SERVICE_ACCOUNT_TOKEN e PIPELINE_OP_ENVIRONMENT_ID (chmod 600), o acesso de leitura de
# pipeline_prod, de onde o relator do deploy busca a chave de dispositivo (na transicao, o par sem prefixo tambem vale).
# As etapas nao o recebem. Sem o arquivo, e sem o par na sessao, o pipeline roda sem relato. Revogar: apague a Service
# Account de pipeline_prod (o acesso) ou `device-key revoke` (a chave); docs/runbook/pipeline-local.md.
EnvironmentFile=-%h/.config/braid-pipeline/op.env
ExecStart="$RUN" --if-changed
# Os testes sobem varios workers (2 a 4 GB cada) e o gradle: o teto protege o resto da maquina.
Nice=10
MemoryHigh=22G
MemoryMax=26G
TimeoutStartSec=90min
# SIGTERM/SIGINT esvaziam o relato do deploy por ate 30 s (INTERRUPT_DRAIN_MS em run.mjs) antes de sair: o prazo de
# parada precisa cobri-lo, senao o SIGKILL do systemd (90 s por padrao no gerenciador de usuario) corta o relato.
TimeoutStopSec=60
EOT

cat >"$UNIT_DIR/$NAME.timer" <<EOT
[Unit]
Description=Verifica a cada 2 minutos se a origin/main mudou (timeline)

[Timer]
OnBootSec=3min
OnUnitInactiveSec=2min
AccuracySec=15s

[Install]
WantedBy=timers.target
EOT

systemctl --user daemon-reload
if [ "${1:-}" = "--ativar" ]; then
  systemctl --user enable --now "$NAME.timer"
  echo "Timer $NAME ligado: a origin/main passa a ser testada e implantada sozinha."
else
  echo "Instalado, mas desligado. Para ligar: bash $SCRIPT_DIR/install.sh --ativar"
  echo "Para rodar uma vez agora: pnpm pipeline"
fi
