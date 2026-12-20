#!/bin/bash
# Substitui o /defaults/startwm.sh do linuxserver/webtop:ubuntu-xfce. O original sobe o XFCE com `dbus-launch`, que cria
# um barramento num endereco aleatorio que so a sessao conhece; aqui o barramento fica num endereco fixo e o
# session-env o grava para o `docker exec` do worker (computer-use-mcp) achar a mesma sessao.

# the desktop owns its cursor and Qt theme, not the base defaults
unset XCURSOR_THEME QT_QPA_PLATFORMTHEME

# Default settings
if [ ! -d "${HOME}"/.config/xfce4/xfconf/xfce-perchannel-xml ]; then
  mkdir -p "${HOME}"/.config/xfce4/xfconf/xfce-perchannel-xml
  cp /defaults/xfce/* "${HOME}"/.config/xfce4/xfconf/xfce-perchannel-xml/
fi

SESSION_DIR=/tmp/agent-session
mkdir -p "$SESSION_DIR"
chmod 700 "$SESSION_DIR"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$SESSION_DIR/bus"
if ! dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply / org.freedesktop.DBus.GetId >/dev/null 2>&1; then
  rm -f "$SESSION_DIR/bus"
  dbus-daemon --session --address="$DBUS_SESSION_BUS_ADDRESS" --fork --nopidfile >/dev/null
fi
session-env

# Start DE
exec /usr/bin/xfce4-session > /dev/null 2>&1
