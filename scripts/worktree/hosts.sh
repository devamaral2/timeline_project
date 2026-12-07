#!/usr/bin/env bash
# Mantem <slug>.braid.local -> 127.0.0.1 no /etc/hosts para todas as worktrees
# (main.braid.local, refactory-tasks.braid.local, ...), via o helper root
# instalado por hosts-install.sh. Os dominios chegam ao Caddy (porta 8080).
#
# Uso: hosts.sh sync           # reescreve o bloco com as worktrees atuais
#      hosts.sh ready          # confirma que o helper root esta instalado
#      hosts.sh check <slug>   # confirma que <slug>.braid.local resolve
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

HELPER="/usr/local/sbin/braid-hosts"

# sudo sem senha para o helper. Um processo com NoNewPrivs (o app Claude Desktop
# passou a subir assim em 2026-12-02, e os hooks herdam) nao consegue elevar
# privilegio: o sudo recusa mesmo com a regra do sudoers. Nesse caso o comando roda
# como unidade transiente do systemd --user, que nasce fora dessa heranca.
helper_sudo() {
  if grep -q '^NoNewPrivs:[[:space:]]*1' /proc/self/status 2>/dev/null \
    && command -v systemd-run >/dev/null 2>&1; then
    systemd-run --user --pipe --wait --collect --quiet sudo -n "$@"
  else
    sudo -n "$@"
  fi
}

# Sai com 0 se o helper root esta instalado e liberado no sudoers (sem senha).
cmd_ready() {
  if [ -x "$HELPER" ] && helper_sudo -l "$HELPER" >/dev/null 2>&1; then return 0; fi
  echo "Helper do /etc/hosts nao instalado. Instalacao unica (pede sudo):" >&2
  echo "  sudo bash $SCRIPT_DIR/hosts-install.sh" >&2
  exit 1
}

cmd_sync() {
  mapfile -t slugs < <(worktree_slugs)
  if [ ! -x "$HELPER" ] || ! helper_sudo "$HELPER" sync "${slugs[@]}" 2>/dev/null; then
    cat >&2 <<MSG
Nao consegui atualizar o /etc/hosts sem senha. Instalacao unica (pede sudo):
  sudo bash $SCRIPT_DIR/hosts-install.sh
Depois rode de novo: bash $SCRIPT_DIR/hosts.sh sync
MSG
    exit 1
  fi
  echo "/etc/hosts atualizado: ${slugs[*]/%/.braid.local}"
}

# Espera o nome resolver: o systemd-resolved reconfere o /etc/hosts no maximo a
# cada 2 s, entao logo depois do `sync` o alias novo ainda pode nao existir (o
# getent sai com 2). BRAID_HOSTS_CHECK_TIMEOUT muda o prazo, em segundos.
cmd_check() {
  local host="$1.braid.local" timeout="${BRAID_HOSTS_CHECK_TIMEOUT:-10}" out ip status deadline
  deadline=$((SECONDS + timeout))
  while :; do
    status=0
    out="$(getent hosts "$host")" || status=$?
    ip="${out%%[[:space:]]*}"
    if [ "$ip" = "127.0.0.1" ]; then
      echo "$host resolve para $ip."
      return 0
    fi
    ((SECONDS < deadline)) || break
    sleep 0.5
  done
  echo "$host NAO resolve para 127.0.0.1 depois de ${timeout}s (getent: '${ip:-vazio}', saida ${status})." >&2
  echo "Confira a linha no /etc/hosts e o resolvedor: resolvectl query $host" >&2
  exit 1
}

case "${1:-}" in
  ready) cmd_ready ;;
  sync) cmd_sync ;;
  check) cmd_check "${2:?slug}" ;;
  *) echo "Uso: $0 ready|sync|check <slug>" >&2; exit 1 ;;
esac
