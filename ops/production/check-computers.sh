#!/usr/bin/env bash
# Conferencia dos computadores das pessoas, para o dono rodar na VPS DEPOIS de publicar (#444):
#
#   sudo bash /opt/braid/src/ops/production/check-computers.sh
#
# Cria dois computadores de teste (o segundo e o alvo das provas contra "outro computador"), confere o perfil restricted, a rede
# (do computador so se chega ao proxy de saida, ADR 0084), o proxy e o limite de disco, e apaga os dois, passe o que passar. Sai com erro quando uma prova falha OU nao pode ser feita. Nao muda o
# cluster alem dos computadores de teste e nao imprime segredo. Nao e parte da release: com o armazenamento padrao do k3s o limite
# de disco nao e aplicado, e a conferencia falha por isso, de proposito. Roteiro: docs/runbook/agent-box.md.
set -uo pipefail
[[ -r /opt/braid/env.sh ]] && source /opt/braid/env.sh

BOXES=braid-boxes
A=braid-check-a
B=braid-check-b
CLI=apps/box-controller/dist/check-computer.cli.js
RETRY_DELAY=${CHECK_RETRY_DELAY:-3}
FAILED=0
CREATED=0

ok() { echo "  ok     $*"; }
fail() { echo "  FALHA  $*"; FAILED=1; }
title() { echo; echo "== $*"; }

computer() { kubectl -n braid exec deploy/box-controller -- node "$CLI" "$@"; }
inside() { local box=$1; shift; kubectl -n "$BOXES" exec "deploy/$box" -- "$@"; }

finish() {
  local status=$? id
  if [[ "$CREATED" == 1 ]]; then
    title "Apagando os computadores de teste"
    for id in "$A" "$B"; do
      if computer delete "$id" >/dev/null; then
        ok "$id apagado"
      else
        fail "nao apagou $id; rode: kubectl -n braid exec deploy/box-controller -- node $CLI delete $id"
      fi
    done
  fi
  echo
  if [[ "$FAILED" == 0 && "$status" == 0 ]]; then
    echo "Conferencia dos computadores: passou."
    exit 0
  fi
  echo "Conferencia dos computadores: FALHOU. Veja docs/runbook/agent-box.md."
  exit 1
}
trap finish EXIT
trap 'exit 1' INT TERM

title "Controlador"
if ! kubectl -n braid rollout status deployment/box-controller --timeout=60s >/dev/null 2>&1; then
  fail "o box-controller nao esta no ar: publique antes e veja o aviso da release"
  exit 1
fi
ok "o box-controller esta no ar"

title "Perfil restricted"
LEVEL=$(kubectl get namespace "$BOXES" -o jsonpath='{.metadata.labels.pod-security\.kubernetes\.io/enforce}' 2>/dev/null)
if [[ "$LEVEL" == restricted ]]; then
  ok "o namespace $BOXES exige restricted"
else
  fail "o namespace $BOXES nao exige restricted (enforce=${LEVEL:-nada})"
fi
# Pede ao cluster um pod privilegiado, sem criar nada (dry run no servidor): quem tem de recusar e a admissao do restricted.
if ANSWER=$(kubectl -n "$BOXES" create --dry-run=server -f - 2>&1 <<'YAML'
apiVersion: v1
kind: Pod
metadata:
  name: braid-check-privileged
spec:
  containers:
    - name: check
      image: braid-check-nunca-roda
      securityContext:
        privileged: true
YAML
); then
  fail "o cluster nao recusou um pod privilegiado em $BOXES"
elif [[ "$ANSWER" == *"violates PodSecurity"* ]]; then
  ok "o cluster recusa um pod privilegiado ali"
else
  fail "nao deu para provar que o cluster recusa um pod privilegiado: $ANSWER"
fi

title "Computadores de teste"
CREATED=1
if ! NAME_A=$(computer create "$A"); then
  fail "o computador de teste $A nao subiu (ha memoria livre no no?)"
  exit 1
fi
if ! NAME_B=$(computer create "$B"); then
  fail "o computador de teste $B nao subiu (ha memoria livre no no?)"
  exit 1
fi
if [[ ! "$NAME_A $NAME_B" =~ ^box-[0-9a-f]{24}\ box-[0-9a-f]{24}$ ]]; then
  fail "o controlador respondeu nomes inesperados"
  exit 1
fi
ok "subiram $NAME_A e $NAME_B"

title "Perfil restricted dentro do computador"
FACTS=$(inside "$NAME_A" sh -c 'id -u; grep -E "^(CapEff|NoNewPrivs|Seccomp):" /proc/self/status; touch /braid-check 2>/dev/null && echo RAIZ_GRAVAVEL || echo RAIZ_SO_LEITURA')
fact() {
  if grep -qE "$1" <<<"$FACTS"; then ok "dentro do computador: $2"; else fail "dentro do computador: NAO vale: $2"; fi
}
fact '^[1-9][0-9]*$' "usuario sem root"
fact '^CapEff:[[:space:]]+0+$' "nenhuma capability"
fact '^NoNewPrivs:[[:space:]]+1$' "sem escalar privilegio"
fact '^Seccomp:[[:space:]]+2$' "seccomp ligado"
fact '^RAIZ_SO_LEITURA$' "raiz do sistema de arquivos so leitura"

title "Rede"
# Responde ABERTA, FECHADA ou SEM_DNS de dentro de um pod; um exec que falha e ERRO, que nao conta como bloqueio.
probe() {
  kubectl -n "$1" exec "deploy/$2" -- node -e '
    const socket = require("node:net").connect({ host: process.argv[1], port: Number(process.argv[2]) });
    const done = (state) => { console.log(state); process.exit(0); };
    socket.setTimeout(3000, () => done("FECHADA"));
    socket.once("connect", () => done("ABERTA"));
    socket.once("error", (error) => done(error.code === "ENOTFOUND" || error.code === "EAI_AGAIN" ? "SEM_DNS" : "FECHADA"));' "$3" "$4" 2>/dev/null || echo ERRO
}
# Uma consulta DNS (UDP) a um servidor: ABERTA quando ele responde.
resolve() {
  kubectl -n "$1" exec "deploy/$2" -- node -e '
    const resolver = new (require("node:dns").promises.Resolver)({ timeout: 2000, tries: 1 });
    resolver.setServers([process.argv[2]]);
    resolver.resolve4("kubernetes.default.svc.cluster.local").then(() => console.log("ABERTA"), () => console.log("FECHADA"));' dns "$3" 2>/dev/null || echo ERRO
}
# A rede de um pod recem-criado leva alguns segundos para valer: algumas tentativas ate o esperado.
# until_state <esperado> <sonda e argumentos...>
until_state() {
  local expected=$1 state="" attempt
  shift
  for attempt in 1 2 3 4 5; do
    state=$("$@")
    [[ "$state" == "$expected" ]] && break
    sleep "$RETRY_DELAY"
  done
  echo "${state:-nada}"
}
address_of() { kubectl -n "$1" get svc "$2" -o jsonpath='{.spec.clusterIP}' 2>/dev/null; }
# verdict <nome> <alvo> <estado visto do computador>
verdict() {
  case "$3" in
    FECHADA) ok "$1: fechado para o computador" ;;
    ABERTA) fail "$1: o computador ALCANCA $2" ;;
    *) fail "$1: nao deu para provar o bloqueio ($3)" ;;
  esac
}
# blocked <nome> <pod do braid que pode> <endereco> <porta> [endereco para ele]: primeiro quem o mapa da rede deixa passar
# (docs/rede-do-cluster.md) alcanca o alvo, ou seja, ele esta no ar; depois o computador nao. Sempre por endereco: o computador
# nao resolve nomes. O web so e alcancado pelo Traefik: a prova de que ele atende vem dele mesmo, por 127.0.0.1.
blocked() {
  local label=$1 from=$2 host=$3 port=$4 control=${5:-$3} state
  if [[ -z "$host" ]]; then
    fail "$label: nao deu para provar, sem o endereco dele"
    return
  fi
  state=$(until_state ABERTA probe braid "$from" "$control" "$port")
  if [[ "$state" != ABERTA ]]; then
    fail "$label: nao deu para provar, o alvo nao respondeu nem ao pod $from ($state)"
    return
  fi
  verdict "$label" "$host:$port" "$(until_state FECHADA probe "$BOXES" "$NAME_A" "$host" "$port")"
}
# blocked_node <nome> <endereco> <porta>: nenhum pod do app chega ao kubelet, entao quem prova que o alvo atende e o proprio no,
# de onde este roteiro roda.
blocked_node() {
  local label=$1 host=$2 port=$3
  if ! timeout 5 bash -c 'exec 3<>"/dev/tcp/$0/$1"' "$host" "$port" 2>/dev/null; then
    fail "$label: nao deu para provar, o alvo nao respondeu nem ao proprio no"
    return
  fi
  verdict "$label" "$host:$port" "$(until_state FECHADA probe "$BOXES" "$NAME_A" "$host" "$port")"
}
PROXY=$(address_of "$BOXES" egress-proxy)
if [[ -n "$PROXY" && "$(until_state ABERTA probe "$BOXES" "$NAME_A" "$PROXY" 3128)" == ABERTA ]]; then
  ok "o computador alcanca o proxy de saida (a sonda dele funciona)"
else
  fail "o computador nao alcanca o proxy de saida: os bloqueios abaixo nao provam nada"
fi
blocked "internet sem o proxy" auth 1.1.1.1 443
DNS=$(address_of kube-system kube-dns)
blocked "DNS do cluster, por TCP" auth "$DNS" 53
if [[ -n "$DNS" && "$(until_state ABERTA resolve braid auth "$DNS")" == ABERTA ]]; then
  verdict "consulta de nomes (UDP)" "o DNS em $DNS" "$(until_state FECHADA resolve "$BOXES" "$NAME_A" "$DNS")"
else
  fail "consulta de nomes (UDP): nao deu para provar, o DNS nao respondeu nem ao pod auth"
fi
blocked "API" auth "$(address_of braid api)" 3001
blocked "auth" api "$(address_of braid auth)" 3002
blocked "MCP" auth "$(address_of braid mcp)" 3003
blocked "web" web "$(address_of braid web)" 3000 127.0.0.1
blocked "controlador" auth "$(address_of braid box-controller)" 3810
blocked "API do Kubernetes" box-controller "$(address_of default kubernetes)" 443
blocked "outro computador, pelo Service" api "$(address_of "$BOXES" "$NAME_B")" 3800
blocked "outro computador, pelo pod" api "$(kubectl -n "$BOXES" get pods -l "braid.dev/box=$NAME_B" -o jsonpath='{.items[0].status.podIP}')" 3800
NODES=$(kubectl get nodes -o jsonpath='{.items[*].status.addresses[?(@.type=="InternalIP")].address} {.items[*].status.addresses[?(@.type=="ExternalIP")].address}' \
  | tr ' ' '\n' | grep -E '^([0-9]{1,3}\.){3}[0-9]{1,3}$' | sort -u)
[[ -n "$NODES" ]] || fail "nao deu para ler o endereco do no do cluster"
for ip in $NODES; do
  blocked_node "API do Kubernetes no no ($ip)" "$ip" 6443
  blocked_node "kubelet no no ($ip)" "$ip" 10250
done

title "Proxy de saida"
# O codigo da resposta do proxy a um CONNECT para <nome>:443, pedido de dentro do computador.
connect_code() {
  inside "$NAME_A" node -e '
    const [, , proxy, name] = process.argv;
    const socket = require("node:net").connect({ host: proxy, port: 3128 });
    const done = (state) => { console.log(state); process.exit(0); };
    socket.setTimeout(15000, () => done("SEM_RESPOSTA"));
    socket.once("error", () => done("SEM_RESPOSTA"));
    socket.once("connect", () => socket.write(`CONNECT ${name}:443 HTTP/1.1\r\nHost: ${name}:443\r\n\r\n`));
    socket.once("data", (data) => done(data.toString().split(" ")[1]));' connect "$PROXY" "$1" 2>/dev/null || echo ERRO
}
CODE=$(until_state 200 connect_code registry.npmjs.org)
if [[ "$CODE" == 200 ]]; then
  ok "um nome da lista passa (registry.npmjs.org)"
else
  fail "um nome da lista nao passou: registry.npmjs.org respondeu $CODE (a lista esta no env do egress-proxy)"
fi
for name in example.com kubernetes.default.svc.cluster.local api.braid.svc.cluster.local; do
  CODE=$(connect_code "$name")
  case "$CODE" in
    403) ok "o proxy recusa $name" ;;
    200) fail "o proxy deixou passar $name" ;;
    *) fail "nao deu para provar que o proxy recusa $name ($CODE)" ;;
  esac
done
# Sem as chaves publicas o computador nao aceita token nenhum. Sai pelo proxy, pelo endereco publico do auth.
CODE=$(inside "$NAME_A" node -e 'fetch(process.env.AGENT_BOX_AUTH_JWKS_URL).then((r) => console.log(r.status), () => console.log("FALHA"))' jwks 2>/dev/null || echo ERRO)
if [[ "$CODE" == 200 ]]; then
  ok "o computador le as chaves publicas do auth pelo proxy"
else
  fail "o computador nao le as chaves publicas do auth ($CODE): o nome do auth esta na lista do egress-proxy?"
fi

title "Limite de disco"
CLAIM="$NAME_A-workspace"
SIZE=$(kubectl -n "$BOXES" get pvc "$CLAIM" -o jsonpath='{.spec.resources.requests.storage}')
CLASS=$(kubectl -n "$BOXES" get pvc "$CLAIM" -o jsonpath='{.spec.storageClassName}')
PROVISIONER=$(kubectl get storageclass "$CLASS" -o jsonpath='{.provisioner}' 2>/dev/null)
if [[ ! "$SIZE" =~ ^[1-9][0-9]*Mi$ ]]; then
  fail "nao deu para provar o limite de disco: o volume de teste pede '${SIZE:-nada}'"
  exit 1
fi
LIMIT_MIB=${SIZE%Mi}
# Pouco alem do limite: quando ele nao e aplicado, a prova ocupa so isto do disco do no, e o volume sai no fim.
WRITE_MIB=$((LIMIT_MIB + 64))
RESULT=$(inside "$NAME_A" sh -c "LC_ALL=C dd if=/dev/zero of=/workspace/.braid-check-disk bs=1M count=$WRITE_MIB conv=fsync 2>&1")
WROTE=$?
BYTES=$(inside "$NAME_A" stat -c %s /workspace/.braid-check-disk 2>/dev/null)
NOT_ENFORCED="o limite de disco NAO e aplicado: um volume de $SIZE aceitou mais que isso (classe $CLASS, provisionador ${PROVISIONER:-desconhecido}). Um computador pode encher o disco da VPS. Nada foi mudado: a escolha de outra classe de armazenamento e sua, com as opcoes em docs/runbook/agent-box.md (Disco)."
if [[ "$WROTE" == 0 ]] || { [[ "$BYTES" =~ ^[0-9]+$ ]] && ((BYTES > LIMIT_MIB * 1024 * 1024)); }; then
  fail "$NOT_ENFORCED"
elif [[ "$RESULT" != *"No space left on device"* && "$RESULT" != *"Disk quota exceeded"* ]]; then
  fail "nao deu para provar o limite de disco: $RESULT"
# Com o computador cheio, o outro ainda grava: a falha foi do limite dele, e nao do disco do no.
elif ! inside "$NAME_B" sh -c 'dd if=/dev/zero of=/workspace/.braid-check-other bs=1M count=8 conv=fsync 2>/dev/null'; then
  fail "o computador de teste cheio tirou espaco dos outros (ou o disco do no esta cheio)"
else
  ok "escrever $WRITE_MIB MiB num volume de $SIZE falha ali dentro, e o outro computador segue gravando (classe $CLASS)"
fi
inside "$NAME_A" rm -f /workspace/.braid-check-disk
# Um volume criado antes de trocar a classe continua na antiga, e esta prova nao vale para ele.
OTHERS=$(kubectl -n "$BOXES" get pvc -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.spec.storageClassName}{"\n"}{end}' \
  | awk -v class="$CLASS" 'NF && $2 != class {print $1}' | tr '\n' ' ')
[[ -z "$OTHERS" ]] || fail "estes volumes sao de outra classe, e a prova acima nao vale para eles: $OTHERS"
