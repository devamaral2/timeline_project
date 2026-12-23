#!/usr/bin/env bash
# Poe os bancos e a pasta das skills e dos agentes (agent-files.tar) de um pacote ja aberto nos volumes de um cluster novo, antes de o app subir (docs/runbook/restaurar-backup.md).
# Se um pod do app subisse antes, as migrations criariam bancos vazios. Aplica a rede do app, cria so os volumes do manifesto, entra em cada um
# por um pod auxiliar e grava o arquivo pela entrada padrao. Recusa um cluster em que o app ja existe e nunca substitui um
# banco: um volume que ja tem outro arquivo para o script, e a pasta so e gravada onde nao ha nenhuma. Pode ser repetido.
# Uso: restore-data.sh <pasta dos bancos: backups/<carimbo> do pacote aberto>
set -euo pipefail

source /opt/braid/env.sh
fail() { echo "$1" >&2; exit 1; }

BANKS=${1:-}
[[ -n "$BANKS" && -d "$BANKS" ]] || { echo "uso: restore-data.sh <pasta dos bancos do pacote aberto>" >&2; exit 2; }
TEMPLATE=${RESTORE_TEMPLATE:-/opt/braid/src/ops/production/apps.template.yaml}
# A imagem da API da release restaurada, ja importada no k3s: e a que o pod auxiliar usa.
IMAGE="braid-api:$(grep -oE '[0-9a-f]{40}' /opt/braid/release.env | head -1)"

FOUND=0
for name in api.sqlite agents.sqlite auth.sqlite; do
  if [[ -f "$BANKS/$name" ]]; then FOUND=1; else echo "AVISO: o pacote esta sem $name; o app vai criar um banco vazio." >&2; fi
done
[[ "$FOUND" == 1 ]] || fail "Nenhum banco em $BANKS"

EXISTING=$(kubectl -n braid get deployment api worker auth --ignore-not-found -o name)
[[ -z "$EXISTING" ]] || fail "O app ja existe neste cluster ($EXISTING): este script e so para um cluster novo."

# A rede do app (ADR 0086) antes de qualquer pod: o auxiliar nasce sem rede, e o app ja sobe restrito.
# Do clone, como o manifesto: este roteiro costuma rodar de uma copia em /opt/braid/bin.
source "$(dirname "$TEMPLATE")/network-policies.sh"
NETWORK=$(render_network_policies)
kubectl apply -f - <<<"$NETWORK"

# Do manifesto, so os volumes: nenhum Deployment.
awk 'function emit() { if (doc ~ /\nkind: PersistentVolumeClaim\n/) printf "---%s", doc; doc = "\n" }
  BEGIN { doc = "\n" } /^---$/ { emit(); next } { doc = doc $0 "\n" } END { emit() }' "$TEMPLATE" | kubectl apply -f -

HELPER=""
remove_helper() {
  [[ -z "$HELPER" ]] || kubectl -n braid delete pod "$HELPER" --ignore-not-found >&2 || true
  HELPER=""
}
trap remove_helper EXIT

in_volume() { kubectl -n braid exec "pod/$HELPER" -c restore -- sh -c "$1"; }

# Um pod auxiliar monta o volume `<app>-data`, sem rede (nenhuma NetworkPolicy o libera) e sem privilegio, com a imagem da API
# da release restaurada.
start_helper() {
  local app=$1
  HELPER="restore-$app"
  kubectl -n braid delete pod "$HELPER" --ignore-not-found >&2
  kubectl apply -f - <<YAML
apiVersion: v1
kind: Pod
metadata:
  name: $HELPER
  namespace: braid
  labels: {app: braid-restore}
spec:
  restartPolicy: Never
  activeDeadlineSeconds: 1800
  automountServiceAccountToken: false
  securityContext: {runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: {type: RuntimeDefault}}
  volumes:
    - name: data
      persistentVolumeClaim: {claimName: $app-data}
    - name: tmp
      emptyDir: {sizeLimit: 1Gi}
  containers:
    - name: restore
      image: "$IMAGE"
      imagePullPolicy: Never
      command: ["sleep", "1800"]
      securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
      volumeMounts:
        - {name: data, mountPath: /data}
        - {name: tmp, mountPath: /tmp}
      resources:
        requests: {cpu: 50m, memory: 128Mi, ephemeral-storage: 16Mi}
        limits: {cpu: 500m, memory: 512Mi, ephemeral-storage: 2Gi}
YAML
  kubectl -n braid wait --for=condition=Ready "pod/$HELPER" --timeout=300s >&2
}

# Uso: restore_volume <app> <arquivo>...; o volume do app e <app>-data.
restore_volume() {
  local app=$1 file want have files=()
  shift
  for file in "$@"; do [[ ! -f "$BANKS/$file" ]] || files+=("$file"); done
  [[ ${#files[@]} -gt 0 ]] || return 0
  start_helper "$app"
  for file in "${files[@]}"; do
    want=$(sha256sum < "$BANKS/$file" | cut -d' ' -f1)
    # A resposta diz o que ha la: se o `exec` falhar, o script para em vez de concluir que o volume esta vazio.
    have=$(in_volume "if [ -e /data/$file ]; then sha256sum < /data/$file; else echo ausente; fi")
    if [[ "${have%% *}" == "$want" ]]; then echo "$file ja esta no volume $app-data."; continue; fi
    [[ "$have" == ausente ]] || fail "O volume $app-data ja tem um $file diferente: nada foi substituido."
    kubectl -n braid exec -i "pod/$HELPER" -c restore -- sh -c "umask 077; cat > /data/$file.part" < "$BANKS/$file"
    have=$(in_volume "sha256sum < /data/$file.part")
    [[ "${have%% *}" == "$want" ]] || fail "$file chegou diferente ao volume; rode de novo."
    in_volume "rm -f /data/$file-wal /data/$file-shm && mv /data/$file.part /data/$file"
    echo "$file restaurado no volume $app-data."
  done
  remove_helper
}

# A pasta das skills e dos agentes (`AGENT_FILES_DIR`, ADR 0005) fica no volume da API. So e gravada onde nao ha nenhuma (ou
# ha uma vazia): uma pasta com arquivos nunca e substituida nem mesclada. Repetir o script com a pasta ja restaurada (os
# mesmos caminhos) nao muda nada. Um pacote de antes de a pasta entrar no backup nao a tem: avisa e segue.
restore_agent_files() {
  local archive="$BANKS/agent-files.tar" listing details want have
  if [[ ! -f "$archive" ]]; then
    echo "AVISO: o pacote esta sem agent-files.tar; a pasta das skills e dos agentes comeca vazia." >&2
    return 0
  fi
  listing=$(tar -tf "$archive") || fail "O agent-files.tar do pacote nao abre."
  # Confinada a pasta, sem atalho: o que a ADR 0005 proibe na pasta tambem nao entra pela restauracao.
  if grep -qvE '^agent-files(/|$)' <<<"$listing" || grep -qE '(^|/)\.\.(/|$)' <<<"$listing"; then
    fail "O agent-files.tar tem entradas fora da pasta agent-files: nada foi gravado."
  fi
  details=$(tar -tvf "$archive")
  if grep -qE '^[lh]' <<<"$details"; then fail "O agent-files.tar tem atalhos (link): nada foi gravado."; fi
  want=$(sed 's|/$||' <<<"$listing" | LC_ALL=C sort)
  start_helper api
  have=$(in_volume 'if [ -d /data/agent-files ] && [ -n "$(ls -A /data/agent-files)" ]; then cd /data/ && find agent-files | LC_ALL=C sort; else echo vazia; fi')
  if [[ "$have" == "$want" ]]; then
    echo "A pasta agent-files ja esta no volume api-data."
  else
    [[ "$have" == vazia ]] || fail "O volume api-data ja tem uma pasta agent-files diferente: nada foi substituido."
    # Num diretorio de passagem do proprio script, para que uma transferencia cortada nao deixe meia pasta no lugar.
    in_volume "rm -rf /data/.agent-files.part && mkdir /data/.agent-files.part"
    if ! kubectl -n braid exec -i "pod/$HELPER" -c restore -- sh -c "tar -xf - -C /data/.agent-files.part" < "$archive"; then
      in_volume "rm -rf /data/.agent-files.part"
      fail "A pasta agent-files chegou cortada ao volume; nada foi gravado. Rode de novo."
    fi
    have=$(in_volume 'cd /data/.agent-files.part && find agent-files | LC_ALL=C sort')
    if [[ "$have" != "$want" ]]; then
      in_volume "rm -rf /data/.agent-files.part"
      fail "A pasta agent-files chegou diferente ao volume; nada foi gravado. Rode de novo."
    fi
    in_volume "rm -rf /data/agent-files && mv /data/.agent-files.part/agent-files /data/agent-files && rmdir /data/.agent-files.part"
    echo "A pasta agent-files foi restaurada no volume api-data."
  fi
  remove_helper
}

restore_volume api api.sqlite agents.sqlite
restore_volume auth auth.sqlite
restore_agent_files
echo "Bancos e pasta das skills nos volumes. Agora o app pode subir."
