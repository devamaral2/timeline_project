#!/usr/bin/env bash
# Roda NA VPS, como root (via vps-bootstrap.sh): autoriza a chave publica do pipeline local no gha-deploy, com o
# mesmo comando forcado da chave do Actions. Idempotente: se a chave ja esta no arquivo, nao a repete.
#
# Uso: vps-authorize-key.sh <chave-publica-em-base64>
# Variaveis (so para teste): SSH_DIR, OWNER (vazio para nao trocar o dono), FORCED_ENTRY.
set -euo pipefail

PUB="$(printf '%s' "${1:?uso: vps-authorize-key.sh <chave-publica-em-base64>}" | base64 -d)"
SSH_DIR="${SSH_DIR:-/var/lib/gha-deploy/.ssh}"
OWNER="${OWNER-gha-deploy}"
FORCED_ENTRY="${FORCED_ENTRY:-/opt/braid/bin/ssh-deploy-entry}"

# Uma unica linha ssh-ed25519: nada de opcoes, quebras de linha ou outro tipo de chave.
if [[ "$PUB" == *$'\n'* ]] || [[ ! "$PUB" =~ ^ssh-ed25519[[:space:]]+([A-Za-z0-9+/=]+)([[:space:]][^\"]*)?$ ]]; then
  echo "A chave publica nao e uma linha ssh-ed25519 valida." >&2
  exit 1
fi
BLOB="${BASH_REMATCH[1]}"

[ -d "$SSH_DIR" ] || {
  echo "$SSH_DIR nao existe: a conta gha-deploy foi criada? (docs/runbook/deploy-inicial-cicd.md, passo 4)" >&2
  exit 1
}
[ -x "$FORCED_ENTRY" ] || {
  echo "$FORCED_ENTRY nao esta instalado: sem o comando forcado a chave abriria um shell." >&2
  exit 1
}

file="$SSH_DIR/authorized_keys"
touch "$file"
# Um arquivo sem a quebra final juntaria a linha nova com a ultima chave.
if [ -s "$file" ] && [ "$(tail -c1 "$file" | wc -l)" -eq 0 ]; then echo >>"$file"; fi

if grep -qF "$BLOB" "$file"; then
  echo "A chave ja estava autorizada."
else
  printf 'restrict,command="%s" %s\n' "$FORCED_ENTRY" "$PUB" >>"$file"
  echo "Chave acrescentada."
fi

if [ -n "$OWNER" ]; then chown "$OWNER:$OWNER" "$file"; fi
chmod 600 "$file"
echo "Chaves autorizadas em $file:"
ssh-keygen -lf "$file"
