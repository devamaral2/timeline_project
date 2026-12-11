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

# Só gira o registro quando a release pedida é outra: o retry da mesma release (ex.: o sync do Hermes falhou depois do
# release.env) copiaria a atual para "anterior" e a limpeza apagaria as imagens da que serve de rollback.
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
SERVICES=(api auth mcp web)
declare -A TAG
running_tag() {
  local tag
  tag=$(kubectl -n braid get deployment "$1" -o jsonpath="{.spec.template.spec.containers[?(@.name==\"$1\")].image}" 2>/dev/null \
    | sed -n "s/^braid-$1://p" || true)
  [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || return 0
  docker image inspect "braid-$1:$tag" >/dev/null 2>&1 || return 0
  grep -qE "(^|/)braid-$1:$tag\$" <<<"$K3S_IMAGES" || return 0
  echo "$tag"
}
build_image() {
  case "$1" in
    web)
      docker build --no-cache \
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
    # Toda release tem braid-<servico>:$SHA para os quatro: o rollback e a limpeza dependem dessa tag.
    [[ "$BASE" == "$SHA" ]] || docker tag "braid-$svc:$BASE" "braid-$svc:$SHA"
    TAG[$svc]=$BASE
  else
    echo "Imagem $svc: construindo."
    build_image "$svc"
    TAG[$svc]=$SHA
  fi
done

# A API e o auth migram o proprio arquivo SQLite na subida do pod (ADR 0024 e 0025), com uma copia antes de cada
# mudanca de schema.

docker save "braid-api:$SHA" "braid-auth:$SHA" "braid-web:$SHA" "braid-mcp:$SHA" -o /opt/braid/images.tar
k3s ctr images import /opt/braid/images.tar
rm -f /opt/braid/images.tar
k3s ctr images list | grep -F "$SHA"

SED_ARGS=()
for svc in "${SERVICES[@]}"; do SED_ARGS+=(-e "s|braid-$svc:REPLACE_SHA|braid-$svc:${TAG[$svc]}|"); done
sed "${SED_ARGS[@]}" -e "s/REPLACE_SHA/$SHA/g" ops/production/apps.template.yaml > /opt/braid/k8s/apps.yaml
kubectl apply -f /opt/braid/k8s/apps.yaml
# Os Ingress tambem vem do checkout: o deploy substitui o dominio e reaplica os tres, sem depender do que estiver numa
# copia manual em /opt/braid/k8s. O host da API chega ao Auth, que repassa /api/* a API (issue #356).
sed "s/REPLACE_DOMAIN/$DOMAIN/g" ops/production/ingress.template.yaml > /opt/braid/k8s/ingresses.yaml
kubectl apply -f /opt/braid/k8s/ingresses.yaml
# Se um rollout nao assenta, mostra por que antes de falhar: status dos pods,
# ultimo encerramento do container e eventos. Sem `kubectl logs`: o log do
# Actions e publico e o log da aplicacao pode carregar dados sensiveis.
rollout_diagnostics() {
  local app=$1 pod
  echo "::group::Diagnostico do rollout de $app" >&2
  kubectl -n braid get pods -l "app=$app" -o wide >&2 || true
  for pod in $(kubectl -n braid get pods -l "app=$app" -o jsonpath='{.items[*].metadata.name}' 2>/dev/null); do
    kubectl -n braid get pod "$pod" -o jsonpath='{range .status.containerStatuses[*]}{.name}: ready={.ready} restarts={.restartCount} waiting={.state.waiting.reason} lastExit={.lastState.terminated.exitCode} lastReason={.lastState.terminated.reason}{"\n"}{end}' >&2 || true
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

# O MCP so atende o Hermes (ADR 004); web, auth e API nao dependem dele. Se nao
# subir, avisa e segue: nao trava a release das aplicacoes. Causa comum: faltam
# campos do scope mcp-runtime no Environment do 1Password (docs/runbook/hermes.md).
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
# O host da API chega ao Auth, e nao direto ao Service da API (issue #356): /health/ready so existe no Auth, e o
# openapi da API (o unico que anuncia o esquema `gateway-key`) nao pode aparecer nesse host.
curl -fsS "${SMOKE_RETRY[@]}" -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/health/ready" >/dev/null
API_HOST_SPEC=$(curl -fsS "${SMOKE_RETRY[@]}" -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/openapi.json")
if grep -q '"gateway-key"' <<<"$API_HOST_SPEC"; then
  echo "::error title=API sem o Auth na frente::api.$DOMAIN serve o openapi da API: o Ingress precisa apontar para auth:3002." >&2
  exit 1
fi
API_STATUS=$(curl -sS "${SMOKE_RETRY[@]}" -o /dev/null -w '%{http_code}' -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/api/tasks")
test "$API_STATUS" = 401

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
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^braid-[a-z0-9-]+:[0-9a-f]{40}$' \
    | grep -vE ":(${KEEP})$" | xargs -r docker rmi || true
  # No k3s só com todos os rollouts assentados (inclui o mcp): imagem de pod que ainda não subiu não pode sair.
  # Remove por referência (ctr), não por imagem (crictl rmi): uma tag velha que divide o ID com a atual ou a anterior
  # levaria as tags mantidas junto, e os pods usam imagePullPolicy: Never.
  if [[ "$MCP_READY" == 1 ]]; then
    k3s ctr -n k8s.io images list -q 2>/dev/null | grep -E '(^|/)braid-[a-z0-9-]+:[0-9a-f]{40}$' \
      | grep -vE ":(${KEEP})$" \
      | xargs -r -n1 k3s ctr -n k8s.io images rm || true
  fi
fi

# Depois de registrar a release: uma falha aqui deixa o deploy vermelho, mas as
# aplicacoes ja estao no ar na versao nova.
bash ops/production/sync-hermes-skills.sh "$ROOT"
printf 'Deploy concluído: %s\n' "$SHA"
if [[ "$MCP_READY" != 1 ]]; then
  echo "::warning title=MCP fora do ar::Release $SHA no ar, mas o MCP do Hermes nao esta rodando." >&2
fi
