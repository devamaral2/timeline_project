#!/usr/bin/env bash
# Prepara o Hermes de PRODUCAO para atender worktrees deste computador (ADR 0033). MEXE NA VPS e REINICIA o pod do
# Hermes, o que interrompe as execucoes em andamento. Idempotente: rode de novo quando o plugin mudar.
# Uso: pnpm hermes:producao:setup usuario@ip-da-vps-na-tailnet
set -euo pipefail

VPS="${1:?uso: pnpm hermes:producao:setup usuario@ip-da-vps-na-tailnet}"
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
PLUGIN="braid-mcp-por-requisicao"
IN_POD="kubectl -n braid exec -i deploy/hermes --"
# Os comandos do Hermes rodam com o dono do volume, para nao deixar arquivos de root nele.
AS_HERMES="$IN_POD env HOME=/opt/data /command/s6-setuidgid hermes"

remote() { ssh -o BatchMode=yes "$VPS" "export KUBECONFIG=/etc/rancher/k3s/k3s.yaml; $1"; }

cd "$ROOT"

echo "[1/5] Chave de desenvolvimento (o MCP_TOKEN local) no Secret hermes-dev-route"
token="$(ONEPASSWORD_SCOPE=hermes-runtime pnpm --silent secrets:exec -- sh -c 'printf %s "$MCP_TOKEN"')"
[ "${#token}" -ge 32 ] || { echo "MCP_TOKEN local ausente ou curto" >&2; exit 1; }
# Por stdin, nunca em argumento nem na tela.
printf '%s' "$token" | remote "cat | kubectl -n braid create secret generic hermes-dev-route \
  --from-file=BRAID_DEV_MCP_TOKEN=/dev/stdin --dry-run=client -o yaml | kubectl apply -f -"
unset token

echo "[2/5] Plugin $PLUGIN no volume do Hermes"
remote "$AS_HERMES cp -n /opt/data/config.yaml /opt/data/config.yaml.antes-de-$PLUGIN || true" </dev/null
remote "$AS_HERMES mkdir -p /opt/data/plugins/$PLUGIN" </dev/null
for file in plugin.yaml __init__.py; do
  remote "$AS_HERMES sh -c 'cat > /opt/data/plugins/$PLUGIN/$file'" < "ops/hermes/plugins/$PLUGIN/$file"
done
remote "$AS_HERMES hermes plugins enable $PLUGIN --no-allow-tool-override" </dev/null

echo "[3/5] Port-forward da API do Hermes na VPS"
remote "mkdir -p ~/.config/systemd/user && cat > ~/.config/systemd/user/hermes-api-forward.service" \
  < ops/production/hermes-api-forward.service
remote "systemctl --user daemon-reload && systemctl --user enable --now hermes-api-forward.service" </dev/null

echo "[4/5] Pod recriado com o Secret e o plugin"
remote "cat | kubectl -n braid patch deployment hermes --type=strategic --patch-file /dev/stdin" <<'PATCH'
spec:
  template:
    spec:
      containers:
        - name: hermes
          envFrom:
            - secretRef: {name: hermes-env}
            - secretRef: {name: hermes-dev-route, optional: true}
PATCH
remote "kubectl -n braid rollout restart deployment/hermes && kubectl -n braid rollout status deployment/hermes --timeout=300s" </dev/null

echo "[5/5] Tunel local e conferencia"
mkdir -p "$HOME/.config/systemd/user"
sed "s|__VPS__|$VPS|" ops/local/hermes-api-tunnel.service > "$HOME/.config/systemd/user/hermes-api-tunnel.service"
systemctl --user daemon-reload
systemctl --user enable --now hermes-api-tunnel.service
systemctl --user restart hermes-api-tunnel.service

remote "$IN_POD sh -c 'test -n \"\$BRAID_DEV_MCP_TOKEN\"'" </dev/null || { echo "O pod nao recebeu BRAID_DEV_MCP_TOKEN" >&2; exit 1; }
# Pelo config.yaml: a tabela de `hermes plugins list` corta nomes longos.
remote "$IN_POD sh -c 'sed -n \"/^plugins:/,/^model:/p\" /opt/data/config.yaml'" </dev/null | grep -qx " *- $PLUGIN" \
  || { echo "O plugin nao esta ligado no config.yaml" >&2; exit 1; }
curl -fsS --retry 10 --retry-delay 3 --retry-all-errors -o /dev/null http://127.0.0.1:18642/health
echo "Pronto: a API do Hermes de producao responde em http://127.0.0.1:18642."
echo "Antes de pedir algo que grave, siga a conferencia do runbook (hermes-producao-no-desenvolvimento.md)."
