#!/usr/bin/env bash
set -euo pipefail

SHA=${1:?usage: deploy-release.sh <commit-sha>}
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA inválido" >&2; exit 2; }
source /opt/braid/env.sh
ROOT=/opt/braid/src
cd "$ROOT"
test "$(git rev-parse HEAD)" = "$SHA"
test -n "${OP_ENVIRONMENT_ID:-}" || { echo "OP_ENVIRONMENT_ID ausente" >&2; exit 1; }
test -r /opt/braid/private/onepassword-token || { echo "Token do 1Password ausente" >&2; exit 1; }

# Só gira o registro quando a release pedida é outra: o retry da mesma release (ex.: um passo depois do
# release.env falhou) copiaria a atual para "anterior" e a limpeza apagaria as imagens da que serve de rollback.
CURRENT=$(grep -oE '[0-9a-f]{40}' /opt/braid/release.env 2>/dev/null | head -1 || true)
if [[ -f /opt/braid/release.env && "$CURRENT" != "$SHA" ]]; then
  cp /opt/braid/release.env /opt/braid/previous-release.env
fi
# O backup vem do proprio checkout: o script instalado em /opt/braid/bin fica para tras e e root, e o deploy
# precisa da versao que acabou de ser revisada (foi o que travou as releases depois do Postgres sair do ar).
bash ops/production/backup.sh
bash ops/production/check-auth-schema.sh "$ROOT"

# Só reconstrói o serviço cujas entradas mudaram (ops/production/service-changes.sh). O que não mudou reaproveita a
# imagem que já roda no cluster, e o manifesto continua apontando para ela: o pod não é recriado. Na dúvida (sem imagem
# no Docker ou no k3s, commit base fora do clone, serviço novo) constrói. `/opt/braid/force-rebuild` com nomes de
# serviços (ou `all`) força a construção deles nesta release: o web lê valores do 1Password em build time.
source ops/production/service-changes.sh
FORCE=" $(cat /opt/braid/force-rebuild 2>/dev/null | tr ',\n' '  ' || true) "
K3S_IMAGES=$(k3s ctr -n k8s.io images list -q 2>/dev/null || true)
# A imagem `api` tambem leva o `apps/worker` e o passo de migrations (os tres containers do pod da API, ADR 0058): as
# entradas dela em service-changes.sh incluem apps/worker, packages/agents, packages/runtime e scripts/db.
# `agent-box` e o computador de cada pessoa e `box-controller` quem os cria (ADR 0057 e 0064): os manifestos deles sao
# ops/production/box-controller.yaml, aplicados no fim.
SERVICES=(api auth mcp web agent-box box-controller)
declare -A TAG
# A imagem em uso de um servico. O computador nao tem Deployment na release: a versao no ar e a que o controlador manda a eles.
running_image() {
  case "$1" in
    agent-box)
      kubectl -n braid get deployment box-controller \
        -o jsonpath='{.spec.template.spec.containers[?(@.name=="box-controller")].env[?(@.name=="AGENT_BOX_IMAGE")].value}' ;;
    *) kubectl -n braid get deployment "$1" -o jsonpath="{.spec.template.spec.containers[?(@.name==\"$1\")].image}" ;;
  esac
}
running_tag() {
  local tag
  tag=$(running_image "$1" 2>/dev/null | sed -n "s/^braid-$1://p" || true)
  [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || return 0
  docker image inspect "braid-$1:$tag" >/dev/null 2>&1 || return 0
  grep -qE "(^|/)braid-$1:$tag\$" <<<"$K3S_IMAGES" || return 0
  echo "$tag"
}
# O web le o 1Password em build time, no estagio `builder`: ele roda em TODO build (BUILD_NONCE novo invalida o cache do
# passo), enquanto base, pruner e deps seguem em cache. O hash do turbo inclui BACKEND_URL, AUTH_SERVICE_URL e NODE_ENV
# (globalEnv do turbo.json): um valor novo no Environment e um miss do turbo dentro desse passo, nunca um build velho
# servido do cache. Nao use --no-cache-filter: o BuildKit entrega um cache mount vazio a um passo sem cache.
build_image() {
  case "$1" in
    web)
      docker build \
        --build-arg "BUILD_NONCE=$(date +%s%N)" \
        --build-arg "OP_ENVIRONMENT_ID=$OP_ENVIRONMENT_ID" \
        --secret id=onepassword-token,src=/opt/braid/private/onepassword-token \
        -f apps/web/Dockerfile -t "braid-web:$SHA" . ;;
    *) docker build -f "apps/$1/Dockerfile" -t "braid-$1:$SHA" . ;;
  esac
}
for svc in "${SERVICES[@]}"; do
  BASE=$(running_tag "$svc")
  if [[ -n "$BASE" && "$FORCE" != *" all "* && "$FORCE" != *" $svc "* ]] && ! service_needs_build "$svc" "$BASE" "$SHA"; then
    echo "Imagem $svc: sem mudança desde ${BASE:0:9}; reaproveitada."
    # Toda release tem braid-<servico>:$SHA para todos: o rollback e a limpeza dependem dessa tag.
    [[ "$BASE" == "$SHA" ]] || docker tag "braid-$svc:$BASE" "braid-$svc:$SHA"
    TAG[$svc]=$BASE
  else
    echo "Imagem $svc: construindo."
    build_image "$svc"
    TAG[$svc]=$SHA
  fi
done

# O initContainer do pod da API migra app.db e agents.db uma vez antes de a API e o worker subirem (ADR 0024 e 0058); o
# auth migra o proprio arquivo na subida (ADR 0025). Cada migrate com copia antes de qualquer mudanca de schema.

IMAGES=()
for svc in "${SERVICES[@]}"; do IMAGES+=("braid-$svc:$SHA"); done
docker save "${IMAGES[@]}" -o /opt/braid/images.tar
k3s ctr images import /opt/braid/images.tar
rm -f /opt/braid/images.tar
k3s ctr images list | grep -F "$SHA"

SED_ARGS=()
for svc in "${SERVICES[@]}"; do SED_ARGS+=(-e "s|braid-$svc:REPLACE_SHA|braid-$svc:${TAG[$svc]}|"); done
sed "${SED_ARGS[@]}" -e "s/REPLACE_SHA/$SHA/g" ops/production/apps.template.yaml > /opt/braid/k8s/apps.yaml
kubectl apply -f /opt/braid/k8s/apps.yaml
# A politica de rede do MCP mudou de nome (so a API chega la). O `apply` nao apaga o objeto antigo: sem esta linha ele
# ficaria no cluster para sempre. Idempotente: depois da primeira release nao ha mais nada a apagar.
kubectl -n braid delete networkpolicy mcp-from-hermes-only --ignore-not-found
# Os Ingress tambem vem do checkout: o deploy substitui o dominio e reaplica os tres, sem depender do que estiver na
# copia manual de /opt/braid/k8s.
sed "s/REPLACE_DOMAIN/$DOMAIN/g" ops/production/ingress.template.yaml > /opt/braid/k8s/ingresses.yaml
kubectl apply -f /opt/braid/k8s/ingresses.yaml
# Se um rollout nao assenta, mostra por que antes de falhar: qual container nao
# ficou pronto, status dos pods, ultimo encerramento de cada um e eventos. Sem `kubectl logs`: o log do
# Actions e publico e o log da aplicacao pode carregar dados sensiveis.
rollout_diagnostics() {
  local app=$1 pod
  echo "::group::Diagnostico do rollout de $app" >&2
  kubectl -n braid get pods -l "app=$app" -o wide >&2 || true
  for pod in $(kubectl -n braid get pods -l "app=$app" -o jsonpath='{.items[*].metadata.name}' 2>/dev/null); do
    # Uma linha por container. Com um initContainer (as migrations) que nao terminou, os outros nem subiram: ele e o nome
    # que interessa.
    kubectl -n braid get pod "$pod" -o jsonpath='{range .status.initContainerStatuses[*]}init {.name} {.ready}{"\n"}{end}{range .status.containerStatuses[*]}app {.name} {.ready}{"\n"}{end}' \
      | awk '$1 == "init" && $3 != "true" { print "Nao ficou pronto: " $2; blocked = 1 } $1 == "app" && $3 != "true" && !blocked { print "Nao ficou pronto: " $2 }' >&2 || true
    kubectl -n braid get pod "$pod" -o jsonpath='{range .status.initContainerStatuses[*]}{.name}: ready={.ready} restarts={.restartCount} waiting={.state.waiting.reason} lastExit={.lastState.terminated.exitCode} lastReason={.lastState.terminated.reason}{"\n"}{end}{range .status.containerStatuses[*]}{.name}: ready={.ready} restarts={.restartCount} waiting={.state.waiting.reason} lastExit={.lastState.terminated.exitCode} lastReason={.lastState.terminated.reason}{"\n"}{end}' >&2 || true
    kubectl -n braid get events --field-selector "involvedObject.name=$pod" --sort-by=.lastTimestamp \
      -o custom-columns=TYPE:.type,REASON:.reason,MESSAGE:.message >&2 || true
  done
  echo "::endgroup::" >&2
}

for app in api auth web; do
  if ! kubectl -n braid rollout status "deployment/$app" --timeout=300s; then
    rollout_diagnostics "$app"
    exit 1
  fi
done

# Virada do auth para SQLite (ADR 0025): o primeiro pod sobe com o arquivo sem usuarios. Enquanto o Postgres antigo
# existir, os dados de acesso vem dele uma vez (usuarios, papeis, chaves de dispositivo e de assinatura, auditoria) e o
# auth reinicia. Com usuarios no arquivo, o passo nao faz nada. A senha do Postgres vai pela entrada padrao.
auth_users() {
  kubectl -n braid exec deploy/auth -- node -e '
    const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(process.env.AUTH_DATABASE_PATH, { readOnly: true });
    console.log(db.prepare("SELECT count(*) AS n FROM users").get().n);'
}
if kubectl -n braid get svc postgres >/dev/null 2>&1 && [[ "$(auth_users)" == "0" ]]; then
  OWNER_PW=$(kubectl -n braid get secret postgres-env -o "jsonpath={.data.AUTH_OWNER_PASSWORD}" | base64 -d)
  printf 'postgres://auth_owner:%s@postgres.braid.svc.cluster.local:5432/braid_auth' "$OWNER_PW" \
    | kubectl -n braid exec -i deploy/auth -- node apps/auth/dist/db/copy-from-postgres.cli.js --url-from-stdin
  unset OWNER_PW
  kubectl -n braid rollout restart deployment/auth
  if ! kubectl -n braid rollout status deployment/auth --timeout=300s; then
    rollout_diagnostics auth
    exit 1
  fi
  echo "Auth: dados copiados do Postgres para o SQLite ($(auth_users) usuario(s))."
fi

# O MCP so atende o Claude Code (ADR 004); web, auth e API nao dependem dele. Se nao
# subir, avisa e segue: nao trava a release das aplicacoes. Causa comum: faltam
# campos do scope mcp-runtime no Environment do 1Password (docs/runbook/onepassword.md).
MCP_READY=1
if ! kubectl -n braid rollout status deployment/mcp --timeout=300s; then
  rollout_diagnostics mcp
  echo "::warning title=MCP fora do ar::O deployment mcp nao assentou; o deploy segue sem ele. Veja 'kubectl -n braid logs deploy/mcp --previous' na VPS." >&2
  MCP_READY=0
fi

TRAEFIK_IP=$(kubectl -n kube-system get svc traefik -o jsonpath='{.spec.clusterIP}')
# Logo após o rollout o Traefik ainda pode apontar para o pod antigo (502); repete até assentar.
SMOKE_RETRY=(--retry 10 --retry-delay 3 --retry-all-errors)
curl -fsS "${SMOKE_RETRY[@]}" -o /dev/null -w 'web=%{http_code}\n' -H "Host: web.$DOMAIN" "http://$TRAEFIK_IP"
curl -fsS "${SMOKE_RETRY[@]}" -H "Host: auth.$DOMAIN" "http://$TRAEFIK_IP/health/ready" >/dev/null
# O host da API tem de chegar ao auth (o gateway), nunca direto a API: `/health/ready` so existe no auth. O 401 de
# `/api/tasks` sozinho nao prova isso, porque a API tambem o devolve.
curl -fsS "${SMOKE_RETRY[@]}" -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/health/ready" >/dev/null || {
  echo "api.$DOMAIN nao chega ao auth: confira o Ingress api" >&2
  exit 1
}
# Uma identidade inventada pelo cliente nao vale nada sem sessao.
API_STATUS=$(curl -sS "${SMOKE_RETRY[@]}" -o /dev/null -w '%{http_code}' -H "Host: api.$DOMAIN" -H "x-auth-user-id: smoke" "http://$TRAEFIK_IP/api/tasks")
test "$API_STATUS" = 401 || { echo "api.$DOMAIN/api/tasks sem sessao devolveu $API_STATUS, e nao 401" >&2; exit 1; }

# A API so aceita conexao do auth e do MCP (NetworkPolicy api-from-auth-and-mcp-only). Tenta abrir a porta de dentro de
# um pod e imprime ABERTA ou FECHADA; se o proprio `exec` falhar nao imprime nenhuma das duas, e isso nao conta como bloqueio.
api_port_from() {
  kubectl -n braid exec "deploy/$1" -- node -e '
    const socket = require("node:net").connect({ host: "api.braid.svc.cluster.local", port: 3001 });
    const done = (state) => { console.log(state); process.exit(0); };
    socket.setTimeout(3000, () => done("FECHADA"));
    socket.once("connect", () => done("ABERTA"));
    socket.once("error", (error) => done(error.code === "ENOTFOUND" || error.code === "EAI_AGAIN" ? "SEM_DNS" : "FECHADA"));'
}
# O auth primeiro: com a API fora do ar, "o web nao alcanca" nao provaria nada. A regra leva alguns segundos para valer
# num pod recem-criado, entao cada lado tem algumas tentativas.
expect_api_port() {
  local app=$1 expected=$2 state="" attempt
  for attempt in 1 2 3 4 5; do
    state=$(api_port_from "$app") || state="ERRO"
    [[ "$state" == "$expected" ]] && return 0
    sleep "${API_PORT_RETRY_DELAY:-3}"
  done
  echo "Porta da API vista do pod $app: esperado $expected, veio ${state:-nada}. Confira a NetworkPolicy api-from-auth-and-mcp-only." >&2
  return 1
}
expect_api_port auth ABERTA
expect_api_port web FECHADA

# Os computadores das pessoas (ADR 0057 e 0064), so depois de o app passar: uma release que falha antes disto os deixa como
# estavam. Os manifestos saem deste checkout com a tag de cada imagem. O controlador novo sobe com a AGENT_BOX_IMAGE nova, anuncia
# outra revisao e o auth reaplica todos: quem dorme continua dormindo, o volume fica. Nada aqui apaga objeto do cluster.
#
# O computador sai para a internet publica, menos as faixas privadas. O endereco do proprio no pode ser publico, e por ele se chega
# a API do Kubernetes e ao kubelet: os IPv4 dos nos entram no `except` da regra de saida.
NODE_ADDRESSES=$(kubectl get nodes \
  -o jsonpath='{.items[*].status.addresses[?(@.type=="InternalIP")].address} {.items[*].status.addresses[?(@.type=="ExternalIP")].address}' 2>/dev/null \
  | tr ' ' '\n' | grep -E '^([0-9]{1,3}\.){3}[0-9]{1,3}$' | sort -u | sed 's|$|/32, |' | tr -d '\n' || true)
if [[ -z "$NODE_ADDRESSES" ]]; then
  echo "::warning title=Rede dos computadores::Nao deu para ler o endereco do no do cluster; a regra de saida dos computadores ficou sem ele. Rode ops/production/check-computers.sh." >&2
fi
sed "${SED_ARGS[@]}" -e "s|except: \[|except: [$NODE_ADDRESSES|" ops/production/box-controller.yaml > /opt/braid/k8s/box-controller.yaml

# Como o MCP, o controlador nao trava a release das aplicacoes: avisa e segue. O aviso traz so NOMES de variavel, tirados da
# mensagem de termino do container (que o carregador do 1Password e o controlador escrevem), nunca o log nem um valor.
missing_box_variables() {
  kubectl -n braid get pods -l app=box-controller \
    -o jsonpath='{.items[*].status.containerStatuses[*].lastState.terminated.message} {.items[*].status.containerStatuses[*].state.terminated.message}' 2>/dev/null \
    | grep -oE '\b(AGENT_BOX|BOX_CONTROLLER|OP)_[A-Z0-9_]+\b' | sort -u | tr '\n' ' ' || true
}
BOX_READY=1
if ! kubectl apply -f /opt/braid/k8s/box-controller.yaml; then
  BOX_READY=0
elif ! kubectl -n braid rollout status deployment/box-controller --timeout=300s; then
  BOX_READY=0
fi
if [[ "$BOX_READY" != 1 ]]; then
  rollout_diagnostics box-controller
  MISSING=$(missing_box_variables)
  echo "::warning title=Controlador dos computadores fora do ar::O box-controller nao assentou; o deploy segue sem ele, e os computadores ficam como estavam.${MISSING:+ Variavel ausente ou invalida: ${MISSING% }.} Veja docs/runbook/agent-box.md." >&2
fi

printf 'export SHA=%q\n' "$SHA" > /opt/braid/release.env
rm -f /opt/braid/force-rebuild

# Limpeza de imagens: cada release deixava ~2 GB no Docker e no containerd do k3s (49 GB em ~90 releases), mais um
# build cache sem teto. Mantém só a release atual e a anterior (rollback). Fica depois do release.env e com `|| true`:
# falha aqui nunca derruba uma release que já está no ar.
PREV=$(grep -oE '[0-9a-f]{40}' /opt/braid/previous-release.env 2>/dev/null | head -1 || true)
docker builder prune -f --keep-storage 10GB || true
if [[ -z "$PREV" || "$PREV" == "$SHA" ]]; then
  # Sem uma release anterior distinta não há como saber o que é rollback: apagar tudo menos a atual o destruiria.
  echo "::warning title=Limpeza de imagens pulada::previous-release.env sem SHA anterior distinto de $SHA; nenhuma imagem foi removida." >&2
else
  # Fica a release atual, a anterior e as tags que os pods usam (um serviço sem mudança segue na imagem de uma release
  # mais velha). Só tags de SHA (40 hex) de imagens braid-*: latest, imagens auxiliares e de terceiros ficam.
  KEEP="$SHA|$PREV"
  for svc in "${SERVICES[@]}"; do KEEP+="|${TAG[$svc]}"; done
  # Cada computador aponta para a imagem com que foi aplicado pela ultima vez, tambem quem dorme (zero pods), e sem ela nao acorda
  # (imagePullPolicy: Never). Sem conseguir listar, nenhuma imagem de computador sai.
  COMPUTER_IMAGES_KNOWN=1
  COMPUTER_IMAGES=$(kubectl -n braid-boxes get deployments -o jsonpath='{.items[*].spec.template.spec.containers[*].image}' 2>/dev/null) || {
    COMPUTER_IMAGES_KNOWN=0
    echo "::warning title=Limpeza de imagens::Nao deu para listar os computadores; nenhuma imagem braid-agent-box foi removida." >&2
  }
  COMPUTER_KEEP=$(grep -oE 'braid-agent-box:[0-9a-f]{40}' <<<"${COMPUTER_IMAGES:-}" | sort -u | tr '\n' '|' || true)
  not_of_a_computer() {
    if [[ "$COMPUTER_IMAGES_KNOWN" != 1 ]]; then grep -vE '(^|/)braid-agent-box:'
    elif [[ -n "$COMPUTER_KEEP" ]]; then grep -vE "(^|/)(${COMPUTER_KEEP%|})$"
    else cat
    fi
  }
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^braid-[a-z0-9-]+:[0-9a-f]{40}$' \
    | grep -vE ":(${KEEP})$" | not_of_a_computer | xargs -r docker rmi || true
  # No k3s só com todos os rollouts assentados (inclui o mcp e o box-controller): imagem de pod que ainda não subiu não pode sair.
  # Remove por referência (ctr), não por imagem (crictl rmi): uma tag velha que divide o ID com a atual ou a anterior
  # levaria as tags mantidas junto, e os pods usam imagePullPolicy: Never.
  if [[ "$MCP_READY" == 1 && "$BOX_READY" == 1 ]]; then
    k3s ctr -n k8s.io images list -q 2>/dev/null | grep -E '(^|/)braid-[a-z0-9-]+:[0-9a-f]{40}$' \
      | grep -vE ":(${KEEP})$" | not_of_a_computer \
      | xargs -r -n1 k3s ctr -n k8s.io images rm || true
  fi
fi

# Release registrada e aplicacoes no ar na versao nova.
printf 'Deploy concluído: %s\n' "$SHA"
if [[ "$MCP_READY" != 1 ]]; then
  echo "::warning title=MCP fora do ar::Release $SHA no ar, mas o MCP nao esta rodando." >&2
fi
if [[ "$BOX_READY" != 1 ]]; then
  echo "::warning title=Controlador dos computadores fora do ar::Release $SHA no ar, mas os computadores nao foram atualizados." >&2
fi
