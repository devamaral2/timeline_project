#!/bin/sh
# Instala o Candeia Modelos: o programa que roda modelos de IA neste computador para a versao web do Candeia, sem o app.
#   instalar: curl -fsSL <web>/local-models/install.sh | sh -s -- <web> <servidor> <codigo>
#   remover:  curl -fsSL <web>/local-models/install.sh | sh -s -- --remove
# Tudo fica em ~/.local/share/candeia-modelos (o programa, o Node dele, os modelos e as conversas) e num servico do seu usuario. Nada pede sudo.
set -eu
umask 077

NODE_VERSION=v24.24.0
NODE_SHA256=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
PROGRAM_SHA256=@PROGRAM_SHA256@

HOME_DIR="${XDG_DATA_HOME:-${HOME:?}/.local/share}/candeia-modelos"
UNIT_DIR="${XDG_CONFIG_HOME:-${HOME:?}/.config}/systemd/user"
UNIT=candeia-modelos.service

fail() {
  echo "Candeia Modelos: $1" >&2
  exit 1
}

fetch() { # endereco destino sha256
  curl -fSL --proto '=https,http' --retry 3 -o "$2.part" "$1" || fail "não consegui baixar $1."
  echo "$3  $2.part" | sha256sum -c - >/dev/null 2>&1 || fail "o arquivo $1 chegou diferente do esperado. Tente de novo."
  mv "$2.part" "$2"
}

main() {
  if [ "${1:-}" = "--remove" ]; then
    systemctl --user disable --now "$UNIT" 2>/dev/null || true
    rm -f "${UNIT_DIR:?}/${UNIT:?}"
    systemctl --user daemon-reload 2>/dev/null || true
    # O programa removido no web para como "falhou", e o systemd guardaria isso.
    systemctl --user reset-failed "$UNIT" 2>/dev/null || true
    rm -rf "${HOME_DIR:?}"
    echo "Candeia Modelos removido, com os modelos e as conversas que estavam neste computador."
    exit 0
  fi

  [ "$#" -eq 3 ] || fail "copie o comando inteiro da tela de modelos do Candeia."
  web="$1"
  server="$2"
  code="$3"
  [ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] || fail "por enquanto só funciona em Linux x86_64."
  for tool in curl tar gzip sha256sum systemctl; do
    command -v "$tool" >/dev/null 2>&1 || fail "falta o programa $tool."
  done
  systemctl --user show-environment >/dev/null 2>&1 || fail "o systemd do seu usuário não respondeu. Rode o comando num terminal da sua sessão."

  mkdir -p "$HOME_DIR" "$UNIT_DIR"
  chmod 700 "$HOME_DIR"
  node="$HOME_DIR/node-$NODE_VERSION"
  if [ ! -x "$node" ]; then
    echo "Baixando o Node.js $NODE_VERSION (56 MB)..."
    archive="$HOME_DIR/node.tar.gz"
    fetch "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.gz" "$archive" "$NODE_SHA256"
    # So o executavel: o npm e o resto do pacote nao servem aqui.
    tar -xzf "$archive" -O "node-$NODE_VERSION-linux-x64/bin/node" >"$node.part"
    chmod 700 "$node.part"
    mv "$node.part" "$node"
    rm -f "${archive:?}"
  fi
  echo "Baixando o Candeia Modelos..."
  fetch "$web/local-models/candeia-modelos.cjs" "$HOME_DIR/candeia-modelos.cjs" "$PROGRAM_SHA256"

  "$node" "$HOME_DIR/candeia-modelos.cjs" pair "$server" "$code" || exit 1

  cat >"$UNIT_DIR/$UNIT" <<UNIT_FILE
[Unit]
Description=Candeia Modelos: roda modelos de IA neste computador

[Service]
ExecStart="$node" "$HOME_DIR/candeia-modelos.cjs" run
Environment="XDG_DATA_HOME=${XDG_DATA_HOME:-$HOME/.local/share}"
Restart=always
RestartSec=10
# 77: a pessoa removeu este computador no web; religar nao adianta.
RestartPreventExitStatus=77
TimeoutStopSec=20
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=default.target
UNIT_FILE
  systemctl --user daemon-reload
  systemctl --user enable "$UNIT" >/dev/null 2>&1 || fail "o systemd não aceitou o serviço."
  systemctl --user restart "$UNIT"
  echo "Pronto. Volte ao Candeia no navegador: este computador aparece na tela de modelos em alguns segundos."
}

# Dentro de uma funcao: um script cortado no caminho nao roda pela metade.
main "$@"
