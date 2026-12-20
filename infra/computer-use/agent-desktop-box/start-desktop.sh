#!/bin/bash
# A sessao grafica do agent-desktop-box: Xvfb, D-Bus de sessao num endereco fixo, openbox com o painel tint2, o Chrome
# visivel (abrir-chrome) e o noVNC para o dono olhar a tela. Se uma peca essencial cai, o container sai e o compose o
# reinicia.
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
export XDG_SESSION_TYPE=x11
SCREEN="${SCREEN:-1440x900x24}"
SESSION_DIR=/tmp/agent-session
mkdir -p "$SESSION_DIR"
chmod 700 "$SESSION_DIR"
# Sem login nao ha /run/user/<uid>; o agent-desktop (entrada fisica, --headed) e os programas da sessao precisam de um.
export XDG_RUNTIME_DIR="$SESSION_DIR/runtime"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"

rm -f "/tmp/.X${DISPLAY#:}-lock" "/tmp/.X11-unix/X${DISPLAY#:}"
Xvfb "$DISPLAY" -screen 0 "$SCREEN" -nolisten tcp -ac +extension XTEST >/dev/null 2>&1 &
for _ in $(seq 50); do
  xdpyinfo >/dev/null 2>&1 && break
  sleep 0.2
done
xdpyinfo >/dev/null 2>&1 || { echo "start-desktop: o Xvfb nao subiu" >&2; exit 1; }

rm -f "$SESSION_DIR/bus"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$SESSION_DIR/bus"
dbus-daemon --session --address="$DBUS_SESSION_BUS_ADDRESS" --fork --nopidfile >/dev/null
session-env

openbox >/dev/null 2>&1 &
tint2 >/dev/null 2>&1 &

# VNC so no loopback do container; o noVNC (websockify) e a unica porta publicada, e o compose a prende no 127.0.0.1 do host.
x11vnc -display "$DISPLAY" -localhost -rfbport 5900 -forever -shared -nopw -quiet >/dev/null 2>&1 &
websockify --web /usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &

abrir-chrome &

echo "start-desktop: tela $SCREEN em $DISPLAY; noVNC na porta 6080"
wait -n
echo "start-desktop: um processo da sessao saiu; encerrando para o compose reiniciar" >&2
exit 1
