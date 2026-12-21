#!/usr/bin/env bash
# Poe os bancos de um pacote ja aberto nos volumes de um cluster novo, antes de o app subir (docs/runbook/restaurar-backup.md).
# Se um pod do app subisse antes, as migrations criariam bancos vazios. Cria so os volumes do manifesto, entra em cada um
# por um pod auxiliar e grava o arquivo pela entrada padrao. Recusa um cluster em que o app ja existe e nunca substitui um
# banco: um volume que ja tem outro arquivo para o script. Pode ser repetido.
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

EXISTING=$(kubectl -n braid get deployment api auth --ignore-not-found -o name)
[[ -z "$EXISTING" ]] || fail "O app ja existe neste cluster ($EXISTING): este script e so para um cluster novo."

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

# Uso: restore_volume <app> <arquivo>...; o volume do app e <app>-data.
restore_volume() {
  local app=$1 file want have files=()
  shift
  for file in "$@"; do [[ ! -f "$BANKS/$file" ]] || files+=("$file"); done
  [[ ${#files[@]} -gt 0 ]] || return 0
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
  securityContext: {runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000}
  volumes:
    - name: data
      persistentVolumeClaim: {claimName: $app-data}
  containers:
    - name: restore
      image: "$IMAGE"
      imagePullPolicy: Never
      command: ["sleep", "1800"]
      volumeMounts:
        - {name: data, mountPath: /data}
YAML
  kubectl -n braid wait --for=condition=Ready "pod/$HELPER" --timeout=300s >&2
  for file in "${files[@]}"; do
    want=$(sha256sum < "$BANKS/$file" | cut -d' ' -f1)
    # A resposta diz o que ha la: se o `exec` falhar, o script para em vez de concluir que o volume esta vazio.
    have=$(in_volume "if [ -e /data/$file ]; then sha256sum < /data/$file; else echo ausente; fi")
    if [[ "${have%% *}" == "$want" ]]; then echo "$file ja esta no volume $app-data."; continue; fi
    [[ "$have" == ausente ]] || fail "O volume $app-data ja tem um $file diferente: nada foi substituido."
    kubectl -n braid exec -i "pod/$HELPER" -c restore -- sh -c "cat > /data/$file.part" < "$BANKS/$file"
    have=$(in_volume "sha256sum < /data/$file.part")
    [[ "${have%% *}" == "$want" ]] || fail "$file chegou diferente ao volume; rode de novo."
    in_volume "rm -f /data/$file-wal /data/$file-shm && mv /data/$file.part /data/$file"
    echo "$file restaurado no volume $app-data."
  done
  remove_helper
}

restore_volume api api.sqlite agents.sqlite
restore_volume auth auth.sqlite
echo "Bancos nos volumes. Agora o app pode subir."
