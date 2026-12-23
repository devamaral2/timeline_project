#!/usr/bin/env bash
set -euo pipefail

SHA=${1:?usage: deploy-release.sh <commit-sha>}
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA inválido" >&2; exit 2; }
source /opt/braid/env.sh
ROOT=/opt/braid/src
cd "$ROOT"
test "$(git rev-parse HEAD)" = "$SHA"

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
# serviços (ou `all`) força a construção deles nesta release. Nada aqui acessa o 1Password: as imagens não levam
# segredo, e o que não é segredo vem dos manifests e dos Dockerfiles versionados.
source ops/production/service-changes.sh
FORCE=" $(cat /opt/braid/force-rebuild 2>/dev/null | tr ',\n' '  ' || true) "
K3S_IMAGES=$(k3s ctr -n k8s.io images list -q 2>/dev/null || true)
# A imagem `api` tambem leva o `apps/worker` e o passo de migrations: o pod da API (a API e o initContainer `migrate`) e o pod do
# worker usam a mesma imagem (ADR 0071). As entradas dela em service-changes.sh incluem apps/worker, packages/agents,
# packages/runtime e scripts/db.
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
for svc in "${SERVICES[@]}"; do
  BASE=$(running_tag "$svc")
  if [[ -n "$BASE" && "$FORCE" != *" all "* && "$FORCE" != *" $svc "* ]] && ! service_needs_build "$svc" "$BASE" "$SHA"; then
    echo "Imagem $svc: sem mudança desde ${BASE:0:9}; reaproveitada."
    # Toda release tem braid-<servico>:$SHA para todos: o rollback e a limpeza dependem dessa tag.
    [[ "$BASE" == "$SHA" ]] || docker tag "braid-$svc:$BASE" "braid-$svc:$SHA"
    TAG[$svc]=$BASE
  else
    echo "Imagem $svc: construindo."
    docker build -f "apps/$svc/Dockerfile" -t "braid-$svc:$SHA" .
    TAG[$svc]=$SHA
  fi
done

# O initContainer do pod da API e o unico que migra app.db e agents.db (ADR 0024 e 0071); o auth migra o proprio arquivo na subida
# (ADR 0025). Cada migrate com copia antes de qualquer mudanca de schema.

IMAGES=()
for svc in "${SERVICES[@]}"; do IMAGES+=("braid-$svc:$SHA"); done
docker save "${IMAGES[@]}" -o /opt/braid/images.tar
k3s ctr images import /opt/braid/images.tar
rm -f /opt/braid/images.tar
k3s ctr images list | grep -F "$SHA"

SED_ARGS=()
for svc in "${SERVICES[@]}"; do SED_ARGS+=(-e "s|braid-$svc:REPLACE_SHA|braid-$svc:${TAG[$svc]}|"); done
# O dominio da instalacao monta o endereco publico do web (AUTH_WEB_APP_URL), como nos Ingress abaixo.
sed "${SED_ARGS[@]}" -e "s/REPLACE_SHA/$SHA/g" -e "s/REPLACE_DOMAIN/$DOMAIN/g" ops/production/apps.template.yaml > /opt/braid/k8s/apps.yaml
# O worker para antes de qualquer migration e so volta depois dela (ADR 0071): nenhum worker, antigo ou novo, roda contra o banco
# enquanto o initContainer da API migra, e o worker novo nunca reinicia a espera de uma migration. Sem Deployment ainda (a primeira
# release com o worker separado), nao ha o que parar: o antigo era um container do pod da API, que o `Recreate` leva junto. Um
# kubectl que falha aqui nao prova que o worker saiu: a release para antes de aplicar.
stop_worker() {
  local existing pods attempt
  existing=$(kubectl -n braid get deployment worker --ignore-not-found -o name) || { echo "Nao deu para ler o Deployment do worker; nada foi aplicado." >&2; return 1; }
  [[ -n "$existing" ]] || return 0
  kubectl -n braid scale deployment/worker --replicas=0 || return 1
  for attempt in $(seq 1 "${WORKER_STOP_ATTEMPTS:-60}"); do
    pods=$(kubectl -n braid get pods -l app=worker -o name) || { echo "Nao deu para listar os pods do worker; nada foi aplicado." >&2; return 1; }
    [[ -z "$pods" ]] && return 0
    sleep "${WORKER_STOP_RETRY_DELAY:-2}"
  done
  echo "O worker ainda tem pod depois de esperar a saida dele ($pods): nada foi aplicado, porque as migrations nao podem rodar com ele no ar. Veja 'kubectl -n braid get pods -l app=worker'." >&2
  return 1
}
stop_worker || exit 1
# Uma publicacao so (ADR 0070): a API nova recusa todo pedido que nao traga o cracha do auth novo, e o auth antigo nao o assina. Nao ha
# ordem que evite a janela: a API e o auth reiniciam juntos, e os pedidos entre um assentar e o outro levam 401 (segundos, o
# rollout de um dos dois). Nada convive de proposito para esconder isso.
kubectl apply -f /opt/braid/k8s/apps.yaml
# As politicas de rede da API e do MCP mudaram de nome (so o auth chega aos dois). O `apply` nao apaga os objetos antigos: sem estas
# linhas eles ficariam no cluster para sempre. Idempotente: depois da primeira release nao ha mais nada a apagar.
kubectl -n braid delete networkpolicy mcp-from-hermes-only --ignore-not-found
kubectl -n braid delete networkpolicy mcp-from-api-only --ignore-not-found
kubectl -n braid delete networkpolicy api-from-auth-and-mcp-only --ignore-not-found
kubectl -n braid delete networkpolicy mcp-from-api-and-auth-only --ignore-not-found
# Os Ingress tambem vem do checkout: o deploy substitui o dominio e reaplica os tres, sem depender do que estiver na
# copia manual de /opt/braid/k8s.
sed "s/REPLACE_DOMAIN/$DOMAIN/g" ops/production/ingress.template.yaml > /opt/braid/k8s/ingresses.yaml
kubectl apply -f /opt/braid/k8s/ingresses.yaml
# Se um rollout nao assenta, mostra por que antes de falhar: qual container nao
# ficou pronto, status dos pods, ultimo encerramento de cada um e eventos. Sem `kubectl logs`: o log do
# Actions e publico e o log da aplicacao pode carregar dados sensiveis.
# O Secret de cada servico e obrigatorio (#461): sem ele o container nao sobe (`CreateContainerConfigError: secret "x" not found`).
# O aviso diz qual Secret falta e o comando que o envia, so com nomes. Os outros motivos de espera nao entram aqui.
missing_secret_hint() {
  local pod=$1 secret service
  kubectl -n braid get pod "$pod" -o jsonpath='{range .status.initContainerStatuses[*]}{.name} {.state.waiting.reason} {.state.waiting.message}{"\n"}{end}{range .status.containerStatuses[*]}{.name} {.state.waiting.reason} {.state.waiting.message}{"\n"}{end}' 2>/dev/null \
    | grep -E ' CreateContainerConfigError ' | grep -oE '(worker|auth)-secrets' | sort -u \
    | while read -r secret; do
        service=${secret%-secrets}
        echo "Falta o Secret ${secret}: no computador do dono, rode 'pnpm secrets:push ${service}' (docs/runbook/troca-segredos-por-servico.md)." >&2
      done || true
}

rollout_diagnostics() {
  local app=$1 ns=${2:-braid} pod
  echo "::group::Diagnostico do rollout de $app" >&2
  kubectl -n "$ns" get pods -l "app=$app" -o wide >&2 || true
  for pod in $(kubectl -n "$ns" get pods -l "app=$app" -o jsonpath='{.items[*].metadata.name}' 2>/dev/null); do
    # Uma linha por container. Com um initContainer (as migrations) que nao terminou, os outros nem subiram: ele e o nome
    # que interessa.
    kubectl -n "$ns" get pod "$pod" -o jsonpath='{range .status.initContainerStatuses[*]}init {.name} {.ready}{"\n"}{end}{range .status.containerStatuses[*]}app {.name} {.ready}{"\n"}{end}' \
      | awk '$1 == "init" && $3 != "true" { print "Nao ficou pronto: " $2; blocked = 1 } $1 == "app" && $3 != "true" && !blocked { print "Nao ficou pronto: " $2 }' >&2 || true
    kubectl -n "$ns" get pod "$pod" -o jsonpath='{range .status.initContainerStatuses[*]}{.name}: ready={.ready} restarts={.restartCount} waiting={.state.waiting.reason} lastExit={.lastState.terminated.exitCode} lastReason={.lastState.terminated.reason}{"\n"}{end}{range .status.containerStatuses[*]}{.name}: ready={.ready} restarts={.restartCount} waiting={.state.waiting.reason} lastExit={.lastState.terminated.exitCode} lastReason={.lastState.terminated.reason}{"\n"}{end}' >&2 || true
    kubectl -n "$ns" get events --field-selector "involvedObject.name=$pod" --sort-by=.lastTimestamp \
      -o custom-columns=TYPE:.type,REASON:.reason,MESSAGE:.message >&2 || true
    missing_secret_hint "$pod"
  done
  echo "::endgroup::" >&2
}

if ! kubectl -n braid rollout status deployment/api --timeout=300s; then
  rollout_diagnostics api
  exit 1
fi
# So agora, com a API pronta (o initContainer dela ja migrou), o worker sobe. O manifesto o deixa em zero replicas, e e este `scale`
# que o liga a cada release. Um worker que nao assenta falha a release, mas nao derruba a API: sao pods separados.
kubectl -n braid scale deployment/worker --replicas=1
if ! kubectl -n braid rollout status deployment/worker --timeout=300s; then
  rollout_diagnostics worker
  exit 1
fi
for app in auth web; do
  if ! kubectl -n braid rollout status "deployment/$app" --timeout=300s; then
    rollout_diagnostics "$app"
    exit 1
  fi
done

# O MCP atende os agentes das pessoas (ADR 0060) e o do app; web, auth e API nao dependem dele. Se nao
# subir, avisa e segue: nao trava a release das aplicacoes. O MCP nao tem segredo: confira o log do pod.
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
# O auth so atende pelos nomes de `AUTH_PUBLIC_HOSTS` (#545). A sonda de saude passa com qualquer nome, entao quem prova a lista
# e o JWKS, nos dois hosts publicos: sem isto, um nome errado derrubaria o login sem falhar a release.
for host in "auth.$DOMAIN" "api.$DOMAIN"; do
  curl -fsS "${SMOKE_RETRY[@]}" -H "Host: $host" "http://$TRAEFIK_IP/.well-known/jwks.json" >/dev/null || {
    echo "O auth nao atende por $host: confira AUTH_PUBLIC_HOSTS no Deployment auth" >&2
    exit 1
  }
done
# Uma identidade inventada pelo cliente nao vale nada sem sessao.
API_STATUS=$(curl -sS "${SMOKE_RETRY[@]}" -o /dev/null -w '%{http_code}' -H "Host: api.$DOMAIN" -H "x-auth-user-id: smoke" "http://$TRAEFIK_IP/api/tasks")
test "$API_STATUS" = 401 || { echo "api.$DOMAIN/api/tasks sem sessao devolveu $API_STATUS, e nao 401" >&2; exit 1; }
# O MCP do app sai no mesmo host, atras do auth (ADR 0060): sem chave de acesso ele nem chega ao MCP.
MCP_STATUS=$(curl -sS "${SMOKE_RETRY[@]}" -o /dev/null -w '%{http_code}' -X POST -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/mcp")
test "$MCP_STATUS" = 401 || { echo "api.$DOMAIN/mcp sem credencial devolveu $MCP_STATUS, e nao 401" >&2; exit 1; }

# A porta interna do auth (token por execucao, ADR 0061 e ADR 0069) nao pode aparecer no endereco publico: o mesmo pedido chega
# ao auth pelo Ingress nos dois hosts e tem de ser 404.
for host in "auth.$DOMAIN" "api.$DOMAIN"; do
  INTERNAL_STATUS=$(curl -sS "${SMOKE_RETRY[@]}" -o /dev/null -w '%{http_code}' -X POST -H "Host: $host" \
    -H "content-type: application/json" --data '{}' "http://$TRAEFIK_IP/internal/run-tokens") || INTERNAL_STATUS="000"
  test "$INTERNAL_STATUS" = 404 || { echo "$host/internal/run-tokens publico devolveu $INTERNAL_STATUS, e nao 404" >&2; exit 1; }
done

# Depois de o worker subir, prova que ele consegue um token do auth com a credencial de servico montada: roda dentro do pod
# `worker` o mesmo pedido da emissao, para uma pessoa ativa do banco do auth. So imprime OK ou o motivo, nunca a credencial nem o token.
active_user() {
  kubectl -n braid exec deploy/auth -- node -e '
    const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(process.env.AUTH_DATABASE_PATH, { readOnly: true });
    console.log(db.prepare("SELECT id FROM users WHERE status = ? ORDER BY created_at LIMIT 1").get("active")?.id ?? "");'
}
WORKER_TOKEN_CHECK='
const fs = require("node:fs");
(async () => {
  const userId = process.argv[1];
  if (!userId) { console.log("SEM_PESSOA_ATIVA: nao ha pessoa ativa para conferir o token"); process.exit(1); }
  const file = process.env.AUTH_CREDENTIAL_FILE;
  if (!file) { console.log("SEM_CREDENCIAL: AUTH_CREDENTIAL_FILE nao esta definido"); process.exit(1); }
  let credential;
  try { credential = fs.readFileSync(file, "utf8").trim(); } catch { console.log("SEM_CREDENCIAL: nao foi possivel ler o arquivo da credencial"); process.exit(1); }
  if (!credential) { console.log("SEM_CREDENCIAL: o arquivo da credencial esta vazio"); process.exit(1); }
  const url = process.env.AUTH_INTERNAL_URL;
  if (!url) { console.log("SEM_ENDERECO: AUTH_INTERNAL_URL nao esta definido"); process.exit(1); }
  try {
    const response = await fetch(url.replace(/\/+$/, "") + "/internal/run-tokens", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + credential },
      body: JSON.stringify({ userId, runId: "release-check", projectId: null, role: "researcher", destination: "app-mcp" }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 200) { console.log("RECUSADO: o auth respondeu HTTP " + response.status); process.exit(1); }
    const body = await response.json().catch(() => ({}));
    if (typeof body.token !== "string" || !body.token) { console.log("SEM_TOKEN: o auth respondeu sem token"); process.exit(1); }
    console.log("OK");
  } catch (error) {
    console.log("FALHA: " + (error && error.name === "TimeoutError" ? "tempo esgotado" : "falha de rede"));
    process.exit(1);
  }
})();
'
ACTIVE_USER_ID=$(active_user 2>/dev/null || true)
if [[ -z "$ACTIVE_USER_ID" ]]; then
  echo "::warning title=Token do worker::Nao deu para achar uma pessoa ativa para conferir o token do worker." >&2
elif WORKER_TOKEN_OUTPUT=$(kubectl -n braid exec deploy/worker -- node -e "$WORKER_TOKEN_CHECK" "$ACTIVE_USER_ID" 2>/dev/null) && [[ "$WORKER_TOKEN_OUTPUT" == "OK" ]]; then
  echo "Worker: o auth emitiu o token da execucao com a credencial de servico."
else
  REASON=${WORKER_TOKEN_OUTPUT:-"nao foi possivel executar a conferencia no worker"}
  echo "::warning title=Token do worker::O worker nao conseguiu um token do auth depois de subir: ${REASON}. Confira a credencial projetada e a porta interna (docs/runbook/deploy-k3s.md)." >&2
fi

# A API so aceita conexao do auth (NetworkPolicy api-from-auth-only), nem o worker, que tem pod proprio. Tenta abrir a porta de dentro de um pod e imprime
# ABERTA ou FECHADA; se o proprio `exec` falhar nao imprime nenhuma das duas, e isso nao conta como bloqueio.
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
  echo "Porta da API vista do pod $app: esperado $expected, veio ${state:-nada}. Confira a NetworkPolicy api-from-auth-only." >&2
  return 1
}
expect_api_port auth ABERTA
expect_api_port web FECHADA
expect_api_port mcp FECHADA
expect_api_port worker FECHADA

# Os computadores das pessoas (ADR 0057 e 0064), so depois de o app passar: uma release que falha antes disto os deixa como
# estavam. Os manifestos saem deste checkout com a tag de cada imagem. O controlador novo sobe com a AGENT_BOX_IMAGE nova, anuncia
# outra revisao e o auth reaplica todos: quem dorme continua dormindo, o volume fica. Nada aqui apaga objeto do cluster.
#
# Um computador so sai pelo proxy (ADR 0084), e o proxy sai para a internet publica, menos as faixas privadas. O endereco do
# proprio no pode ser publico, e por ele se chega a API do Kubernetes e ao kubelet: os IPv4 dos nos entram no `except` da regra
# de saida do proxy.
NODE_ADDRESSES=$(kubectl get nodes \
  -o jsonpath='{.items[*].status.addresses[?(@.type=="InternalIP")].address} {.items[*].status.addresses[?(@.type=="ExternalIP")].address}' 2>/dev/null \
  | tr ' ' '\n' | grep -E '^([0-9]{1,3}\.){3}[0-9]{1,3}$' | sort -u | sed 's|$|/32, |' | tr -d '\n' || true)
# Sem nenhum IPv4 a regra de saida liberaria o proprio no ao proxy: a release falha aqui, antes de o manifesto ser
# escrito e aplicado, e os computadores ficam como estavam (a release nao vira a atual).
if [[ -z "$NODE_ADDRESSES" ]]; then
  echo "::error title=Rede dos computadores::Nao deu para ler nenhum IPv4 dos nos do cluster, e sem ele a regra de saida dos computadores liberaria o proprio no. A release parou antes de aplicar a politica dos computadores; confira o kubectl get nodes e rode de novo (ops/production/check-computers.sh confere a rede)." >&2
  exit 1
fi
sed "${SED_ARGS[@]}" -e "s/REPLACE_DOMAIN/$DOMAIN/g" -e "s|except: \[|except: [$NODE_ADDRESSES|" ops/production/box-controller.yaml > /opt/braid/k8s/box-controller.yaml

# Como o MCP, o controlador nao trava a release das aplicacoes: avisa e segue. O aviso traz so NOMES de variavel, tirados da
# mensagem de termino do container (que o controlador escreve), nunca o log nem um valor.
missing_box_variables() {
  kubectl -n braid get pods -l app=box-controller \
    -o jsonpath='{.items[*].status.containerStatuses[*].lastState.terminated.message} {.items[*].status.containerStatuses[*].state.terminated.message}' 2>/dev/null \
    | grep -oE '\b(AGENT_BOX|BOX_CONTROLLER)_[A-Z0-9_]+\b' | sort -u | tr '\n' ' ' || true
}
BOX_READY=1
PROXY_READY=1
if ! kubectl apply -f /opt/braid/k8s/box-controller.yaml; then
  BOX_READY=0
else
  # A regra de saida para a internet mudou de nome. As politicas somam, e o `apply` nao apaga a antiga: sem esta linha os
  # computadores continuariam alcancando a internet inteira. So depois de a nova existir.
  kubectl -n braid-boxes delete networkpolicy boxes-egress-internet-only --ignore-not-found
  # Sem o proxy os computadores ficam sem saida nenhuma (inclusive para as chaves do auth): avisa, e nao trava a release.
  kubectl -n braid-boxes rollout status deployment/egress-proxy --timeout=300s || PROXY_READY=0
  kubectl -n braid rollout status deployment/box-controller --timeout=300s || BOX_READY=0
fi
if [[ "$PROXY_READY" != 1 ]]; then
  rollout_diagnostics egress-proxy braid-boxes
  echo "::warning title=Proxy de saida dos computadores fora do ar::O egress-proxy nao assentou; o deploy segue sem ele, e os computadores ficam sem saida de rede ate ele subir. Veja 'kubectl -n braid-boxes logs deploy/egress-proxy' na VPS e docs/runbook/agent-box.md." >&2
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
  if [[ "$MCP_READY" == 1 && "$BOX_READY" == 1 && "$PROXY_READY" == 1 ]]; then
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
if [[ "$PROXY_READY" != 1 ]]; then
  echo "::warning title=Proxy de saida dos computadores fora do ar::Release $SHA no ar, mas os computadores estao sem saida de rede." >&2
fi
