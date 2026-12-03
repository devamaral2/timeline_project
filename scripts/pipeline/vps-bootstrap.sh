#!/usr/bin/env bash
# Prepara, UMA vez, o acesso de deploy da maquina de casa a VPS: gera a chave dedicada do pipeline, cria o alias
# SSH `braid-deploy` e autoriza a chave no gha-deploy (o unico passo que exige root na VPS: pede a SUA senha de
# sudo la). No fim testa a autenticacao sem deployar nada.
#
# Uso: bash scripts/pipeline/vps-bootstrap.sh [--check]
#   --check   so testa se o acesso ja funciona; nao altera nada
# Variaveis: BRAID_VPS_ADMIN_HOST (Host SSH do seu usuario na VPS, padrao hermes-server), BRAID_DEPLOY_HOST (alias
# do deploy, padrao braid-deploy), BRAID_PIPELINE_KEY (padrao ~/.ssh/braid-pipeline-deploy).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADMIN_HOST="${BRAID_VPS_ADMIN_HOST:-hermes-server}"
ALIAS="${BRAID_DEPLOY_HOST:-braid-deploy}"
KEY="${BRAID_PIPELINE_KEY:-$HOME/.ssh/braid-pipeline-deploy}"
CONFIG="$HOME/.ssh/config"

# O comando forcado da VPS recusa tudo que nao e o braid-deploy com "Comando de deploy invalido": receber essa
# mensagem prova que a chave autentica e que a restricao esta ativa, sem rodar nenhum deploy.
probe() {
  local out
  out="$(ssh -o BatchMode=yes -o ConnectTimeout=20 "$ALIAS" true 2>&1 || true)"
  [[ "$out" == *"Comando de deploy"* ]]
}

if probe; then
  echo "O acesso de deploy ($ALIAS) ja funciona: a chave autentica e o comando forcado esta ativo."
  exit 0
fi
if [ "${1:-}" = "--check" ]; then
  echo "O acesso de deploy ($ALIAS) ainda nao funciona. Rode sem --check para prepara-lo." >&2
  exit 1
fi

if [ ! -f "$KEY" ]; then
  echo "Gerando a chave $KEY"
  ssh-keygen -t ed25519 -N '' -C "braid-pipeline@$(hostname)" -f "$KEY" -q
  chmod 600 "$KEY"
fi

if ! ssh -G "$ALIAS" | grep -q '^user gha-deploy$'; then
  host="$(ssh -G "$ADMIN_HOST" | awk '$1 == "hostname" {print $2}')"
  port="$(ssh -G "$ADMIN_HOST" | awk '$1 == "port" {print $2}')"
  echo "Criando o Host $ALIAS em $CONFIG ($host:$port, usuario gha-deploy)"
  mkdir -p "$HOME/.ssh"
  {
    printf '\n# Deploy do pipeline local (timeline): so roda o braid-deploy, pelo comando forcado do gha-deploy na VPS.\n'
    printf 'Host %s\n  HostName %s\n  Port %s\n  User gha-deploy\n  IdentityFile %s\n  IdentitiesOnly yes\n' \
      "$ALIAS" "$host" "$port" "$KEY"
  } >>"$CONFIG"
fi

echo "Autorizando a chave na VPS ($ADMIN_HOST). Digite a senha de sudo de la quando pedir."
pub="$(base64 -w0 "$KEY.pub")"
script="$(base64 -w0 "$SCRIPT_DIR/vps-authorize-key.sh")"
# O script vai no proprio comando, em base64, e nao pelo stdin: o sudo precisa do terminal para pedir a senha.
ssh -t "$ADMIN_HOST" "sudo bash -c \"\$(printf %s $script | base64 -d)\" bootstrap $pub"

if probe; then
  echo "Pronto: o acesso de deploy ($ALIAS) funciona. O pipeline ja pode fazer o deploy sozinho."
else
  echo "A chave foi autorizada, mas o teste de autenticacao ainda falha. Veja: ssh -v $ALIAS true" >&2
  exit 1
fi
