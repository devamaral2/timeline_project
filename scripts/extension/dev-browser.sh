#!/usr/bin/env bash
# Abre o navegador de DESENVOLVIMENTO da extensao do Chrome: um Chromium com perfil proprio, separado do
# navegador do dia a dia, que carrega a extensao desta worktree e aponta para um ambiente de desenvolvimento.
# O navegador do dia a dia continua com a extensao apontada para a producao, e os dois nunca dividem
# cookies, sessao nem o endereco guardado (docs/runbook/transcricao-youtube-producao.md, secao 1.3).
#
# Uso (de dentro da worktree; principal ou secundaria):
#   pnpm extension:dev                 abre no alias desta worktree (https://<slug>.braid.local:8443)
#   pnpm extension:dev <endereco>      abre em qualquer outro endereco (outra worktree, localhost, staging)
#
# O que ele faz:
#   1. compila a extensao desta worktree (apps/extension/dist);
#   2. copia o resultado para uma pasta fixa, fora do repositorio, e marca o nome com "(DEV)". A pasta fixa
#      mantem o mesmo id de extensao entre worktrees (o id de uma extensao sem compactacao vem do caminho),
#      entao o endereco e a permissao salvos nas opcoes continuam valendo, e o `dist` que o navegador do dia
#      a dia carrega nunca e o mesmo arquivo que o de desenvolvimento;
#   3. abre o Chromium com `--user-data-dir` proprio e `--load-extension`.
#
# Variaveis (opcionais):
#   BRAID_DEV_BROWSER         binario do navegador (padrao: chromium). O Google Chrome de marca nao aceita
#                             `--load-extension` desde a versao 137; use Chromium ou Chrome for Testing.
#   BRAID_EXTENSION_DEV_DIR   pasta do perfil e da copia (padrao: ~/.local/share/braid-extension-dev)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../worktree/lib.sh
source "$SCRIPT_DIR/../worktree/lib.sh"

ROOT="$(worktree_root)"
cd "$ROOT"

BROWSER="${BRAID_DEV_BROWSER:-chromium}"
DATA_DIR="${BRAID_EXTENSION_DEV_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/braid-extension-dev}"
PROFILE_DIR="$DATA_DIR/profile"
EXTENSION_DIR="$DATA_DIR/extension"
CADDY_HTTPS_PORT="${CADDY_HTTPS_PORT:-8443}"

if ! command -v "$BROWSER" >/dev/null 2>&1; then
  echo "Navegador '$BROWSER' nao encontrado. Instale o Chromium ou aponte BRAID_DEV_BROWSER para outro binario." >&2
  exit 1
fi

# O endereco: o argumento, ou o alias desta worktree.
ADDRESS="${1:-}"
if [ -z "$ADDRESS" ]; then
  if [ "$ROOT" = "$(main_worktree_root)" ]; then
    ADDRESS="https://main.braid.local:${CADDY_HTTPS_PORT}"
  else
    SLUG="$(read_env_var .env.local WORKTREE_SLUG)"
    if [ -z "$SLUG" ]; then
      echo "Esta worktree ainda nao foi provisionada. Rode 'pnpm worktree:provision' ou passe o endereco: pnpm extension:dev <endereco>" >&2
      exit 1
    fi
    ADDRESS="https://${SLUG}.braid.local:${CADDY_HTTPS_PORT}"
  fi
fi
case "$ADDRESS" in
  http://* | https://*) ;;
  *) ADDRESS="https://$ADDRESS" ;;
esac

pnpm --filter @repo/extension run build

mkdir -p "$PROFILE_DIR" "$EXTENSION_DIR"
cp -r apps/extension/dist/. "$EXTENSION_DIR/"
# So a copia ganha a marca: o manifesto do repositorio continua o da producao.
node -e '
  const { readFileSync, writeFileSync } = require("node:fs");
  const file = process.argv[1];
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.name = `${manifest.name} (DEV)`;
  manifest.short_name = `${manifest.short_name} (DEV)`;
  manifest.action.default_title = `${manifest.action.default_title} (DEV)`;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
' "$EXTENSION_DIR/manifest.json"

ALREADY_OPEN=0
if pgrep -f -- "--user-data-dir=$PROFILE_DIR" >/dev/null 2>&1; then ALREADY_OPEN=1; fi

# Solto do terminal: fechar o terminal nao fecha o navegador.
setsid -f "$BROWSER" \
  --user-data-dir="$PROFILE_DIR" \
  --load-extension="$EXTENSION_DIR" \
  --no-first-run \
  --no-default-browser-check \
  "$ADDRESS" >/dev/null 2>&1

echo
echo "Navegador de desenvolvimento aberto em $ADDRESS"
echo "Extensao carregada de $EXTENSION_DIR (copia de $ROOT/apps/extension/dist)"
if [ "$ALREADY_OPEN" = 1 ]; then
  echo
  echo "Ele ja estava aberto: a aba nova abriu na mesma janela e a extensao em memoria e a anterior."
  echo "Para usar o codigo recem-compilado, abra chrome://extensions nele e clique em recarregar no cartao (DEV)."
fi
echo
echo "Se a extensao (DEV) ainda nao aponta para este endereco:"
echo "  1. clique no icone da extensao (ou abra as opcoes dela em chrome://extensions);"
echo "  2. escreva $ADDRESS, clique em Salvar e escolha Permitir;"
echo "  3. entre no app nessa janela (numa worktree: admin@admin.com e a senha ADMIN_PASSWORD)."
