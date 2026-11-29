#!/usr/bin/env bash
# Instala no Hermes LOCAL o plugin `braid-mcp-por-requisicao` (ops/hermes/plugins) e recria a conexao: copia o
# plugin para o volume, liga-o e aponta o MCP `braid` do config.yaml para a porta da principal (3900), quando ela
# responde. Idempotente: rode de novo depois de mudar o plugin. Reinicia o container braid-hermes, o que
# interrompe as execucoes em andamento de qualquer worktree. Uso: pnpm hermes:mcp-plugin
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTAINER="braid-hermes"
PLUGIN="braid-mcp-por-requisicao"
STATIC_URL="http://host.docker.internal:3900/mcp"

if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then
  echo "O container $CONTAINER nao esta no ar. Suba com: pnpm hermes:up" >&2
  exit 1
fi

# Os comandos do Hermes rodam com o dono do volume, para nao deixar arquivos de root nele.
OWNER="$(docker exec "$CONTAINER" stat -c '%u:%g' /opt/data)"
in_hermes() { docker exec -u "$OWNER" -e HOME=/opt/data "$CONTAINER" "$@"; }

in_hermes cp -n /opt/data/config.yaml "/opt/data/config.yaml.antes-de-$PLUGIN"
in_hermes mkdir -p "/opt/data/plugins/$PLUGIN"
for file in plugin.yaml __init__.py; do
  docker cp "$ROOT/ops/hermes/plugins/$PLUGIN/$file" "$CONTAINER:/opt/data/plugins/$PLUGIN/$file"
done
docker exec "$CONTAINER" chown -R "$OWNER" "/opt/data/plugins/$PLUGIN"
in_hermes hermes plugins enable "$PLUGIN" --no-allow-tool-override

# A URL do config.yaml so serve para o Hermes listar as ferramentas e para pedidos feitos por fora do app. Ela so
# muda quando o MCP da principal ja esta na 3900: trocar antes deixaria o Hermes sem nenhuma ferramenta.
if docker exec "$CONTAINER" curl -fsS -m 5 -o /dev/null "${STATIC_URL%/mcp}/health" 2>/dev/null; then
  in_hermes hermes config set mcp_servers.braid.url "$STATIC_URL"
  echo "MCP 'braid' do config.yaml: $STATIC_URL"
else
  echo "AVISO: o container nao alcanca $STATIC_URL (MCP da principal parado ou em outra porta, ou o ufw sem a" >&2
  echo "faixa 3900:3999). A url do config.yaml ficou como estava; rode este script de novo depois de resolver." >&2
fi

docker restart "$CONTAINER" >/dev/null
echo "Plugin $PLUGIN instalado e $CONTAINER reiniciado."
