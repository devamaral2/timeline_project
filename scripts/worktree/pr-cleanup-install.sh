#!/usr/bin/env bash
# Instala o timer de usuario do systemd que roda o pr-cleanup.mjs da worktree
# PRINCIPAL a cada 5 minutos. Uma vez por maquina, sem sudo.
#
# Uso: bash scripts/worktree/pr-cleanup-install.sh [--uninstall]
# Log: journalctl --user -u braid-pr-cleanup
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

NAME=braid-pr-cleanup
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

if [ "${1:-}" = "--uninstall" ]; then
  systemctl --user disable --now "$NAME.timer" 2>/dev/null || true
  rm -f "$UNIT_DIR/$NAME.service" "$UNIT_DIR/$NAME.timer"
  systemctl --user daemon-reload
  echo "Timer $NAME removido."
  exit 0
fi

cd "$SCRIPT_DIR"
MAIN_ROOT="$(main_worktree_root)"
SCRIPT="$MAIN_ROOT/scripts/worktree/pr-cleanup.mjs"
if [ ! -f "$SCRIPT" ]; then
  echo "A principal ainda nao tem $SCRIPT; atualize a main dela (git pull) e rode de novo." >&2
  exit 1
fi

# O servico nao herda o PATH do terminal: grava as pastas das ferramentas de hoje.
SERVICE_PATH=""
for tool in node git gh bash; do
  location="$(command -v "$tool")" || { echo "$tool nao encontrado no PATH." >&2; exit 1; }
  SERVICE_PATH+="$(dirname "$location"):"
done
SERVICE_PATH+="$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin"

mkdir -p "$UNIT_DIR"
cat >"$UNIT_DIR/$NAME.service" <<EOT
[Unit]
Description=Encerra a aplicacao e remove worktrees de PRs fechadas (timeline)

[Service]
Type=oneshot
WorkingDirectory=$MAIN_ROOT
Environment="PATH=$SERVICE_PATH"
ExecStart="$(command -v node)" "$SCRIPT"
TimeoutStartSec=10min
EOT
cat >"$UNIT_DIR/$NAME.timer" <<EOT
[Unit]
Description=A cada 5 minutos, limpa worktrees de PRs fechadas (timeline)

[Timer]
OnActiveSec=1min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
EOT

systemctl --user daemon-reload
systemctl --user enable "$NAME.timer"
systemctl --user restart "$NAME.timer"
echo "Timer $NAME ativo. Log: journalctl --user -u $NAME"
