#!/usr/bin/env bash
# Poe os tres bancos migrados (api.sqlite e agents.sqlite no volume api-data, auth.sqlite no auth-data) como estavam antes de
# uma release, para a imagem anterior poder subir: ela recusa um banco que uma release mais nova migrou. O que foi gravado
# depois da publicacao se perde. Passo a passo e o que fazer antes e depois: docs/runbook/troca-segredos-por-servico.md
# (volta de uma release com migrations) e docs/runbook/deploy-k3s.md ("Voltar a release anterior").
#
# Uso: rollback-data.sh <pasta com api.sqlite, agents.sqlite e auth.sqlite> <commit da release de volta>
#   - a pasta e `backups/<carimbo>` do pacote que o deploy fez antes de aplicar (aberto como em restaurar-backup.md). As
#     copias `<banco>.antes-de-<migration>.sqlite` do volume nao servem de caminho de volta: saem quando a migration da certo;
#   - o commit e o da release que vai voltar (`/opt/braid/previous-release.env`): de la sai a lista de migrations que a imagem
#     dele conhece, e a imagem `braid-api:<commit>` e a do pod auxiliar.
#
# O que faz, em ordem, e para no primeiro problema:
#   1. recusa se a API, o worker ou o auth estiverem no ar (`kubectl scale ... --replicas=0` antes) ou se faltar um dos tres bancos;
#   2. poe cada copia no volume com o nome `<banco>.rollback`, confere o resumo e abre-a: `integrity_check` e as migrations
#      de `schema_migrations`. Uma migration que o commit de volta nao tem faz o script parar, antes de tocar em qualquer
#      banco em uso: seria o banco que a imagem anterior recusa;
#   3. so com os tres conferidos, troca: o banco atual, o `-wal` e o `-shm` vao para `guardado-<carimbo>/` no mesmo volume
#      (nada e apagado) e a copia ocupa o lugar. Um banco ja igual a copia fica como esta.
# Nao mexe nos Deployments (a volta das revisoes e a subida das replicas ficam no runbook), nem na pasta das skills e dos agentes,
# nem nas copias `antes-de-...` que uma migration que falhou tenha deixado no volume. Pode ser repetido.
set -euo pipefail

source /opt/braid/env.sh
fail() { echo "$1" >&2; exit 1; }

BANKS=${1:-}
OLD=${2:-}
[[ -n "$BANKS" && -d "$BANKS" && "$OLD" =~ ^[0-9a-f]{40}$ ]] \
  || { echo "uso: rollback-data.sh <pasta com os tres bancos> <commit da release de volta, 40 caracteres>" >&2; exit 2; }
SRC=${BRAID_SRC:-/opt/braid/src}
IMAGE="braid-api:$OLD"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

# Cada banco, o volume onde mora e a pasta de migrations dele no repositorio.
DATABASES=("api.sqlite api packages/domain/migrations" "agents.sqlite api packages/agents/migrations" "auth.sqlite auth apps/auth/migrations")

for spec in "${DATABASES[@]}"; do
  read -r file _ _ <<<"$spec"
  [[ -f "$BANKS/$file" ]] || fail "Falta $file em $BANKS: os tres bancos voltam juntos, senao um deles fica de uma release que a outra nao conhece."
done
git_src() { git -c safe.directory="$SRC" -C "$SRC" "$@"; }
git_src cat-file -e "$OLD^{commit}" 2>/dev/null \
  || fail "O commit $OLD nao esta no clone $SRC: rode git fetch la (por SHA) e tente de novo."

RUNNING=$(kubectl -n braid get pods -l 'app in (api,worker,auth)' -o name)
[[ -z "$RUNNING" ]] || fail "A API, o worker ou o auth ainda tem pod ($RUNNING): rode 'kubectl -n braid scale deployment/api deployment/worker deployment/auth --replicas=0', espere os pods sairem e tente de novo."

# As migrations que a imagem de volta conhece, uma lista por banco.
known() { git_src ls-tree --name-only "$OLD" -- "$1/" | sed 's|.*/||' | grep -E '\.sql$' | LC_ALL=C sort || true; }

PODS=()
trap 'cleanup' EXIT
cleanup() {
  local pod spec file app
  for pod in "${PODS[@]}"; do
    # So os arquivos de passagem deste script, que nao estao em uso por ninguem.
    for spec in "${DATABASES[@]}"; do
      read -r file app _ <<<"$spec"
      [[ "rollback-$app" != "$pod" ]] || kubectl -n braid exec "pod/$pod" -c rollback -- sh -c "rm -f /data/$file.rollback" >&2 || true
    done
    kubectl -n braid delete pod "$pod" --ignore-not-found >&2 || true
  done
}

in_pod() { local pod=$1; shift; kubectl -n braid exec "pod/$pod" -c rollback -- "$@"; }

# Um pod auxiliar monta o volume `<app>-data`, sem rede e sem privilegio, com a imagem da release de volta (tem o node:sqlite).
start_pod() {
  local app=$1 pod="rollback-$1"
  kubectl -n braid delete pod "$pod" --ignore-not-found >&2
  kubectl apply -f - >&2 <<YAML
apiVersion: v1
kind: Pod
metadata:
  name: $pod
  namespace: braid
  labels: {app: braid-rollback}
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
    - name: rollback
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
  PODS+=("$pod")
  kubectl -n braid wait --for=condition=Ready "pod/$pod" --timeout=300s >&2 \
    || fail "O pod auxiliar $pod nao ficou pronto: a imagem $IMAGE esta no k3s? (sudo k3s ctr -n k8s.io images list -q)"
}

# Abre a copia ja no volume: a integridade e os nomes registrados em schema_migrations, um por linha.
INSPECT='
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(process.argv[1], { readOnly: true });
  const check = db.prepare("PRAGMA integrity_check").get().integrity_check;
  const names = db.prepare("SELECT name FROM schema_migrations ORDER BY name").all().map((row) => row.name);
  db.close();
  console.log("integrity " + check);
  for (const name of names) console.log("migration " + name);
'

# Abre o banco no volume e confere a integridade e cada migration registrada contra as que o commit de volta conhece.
# Uso: inspect_database <banco> <app> <pasta de migrations> <caminho no pod> <o que dizer no fim de cada recusa>
inspect_database() {
  local file=$1 app=$2 directory=$3 path=$4 after=$5 report applied unknown
  report=$(in_pod "rollback-$app" node -e "$INSPECT" "$path") \
    || fail "$file nao abriu como banco do app (sem schema_migrations?); $after"
  [[ "$(sed -n 1p <<<"$report")" == "integrity ok" ]] || fail "$file nao passou no integrity_check ($(sed -n 1p <<<"$report")); $after"
  applied=$(sed -n 's/^migration //p' <<<"$report" | LC_ALL=C sort)
  [[ -n "$applied" ]] || fail "$file nao tem migration registrada; $after"
  [[ -n "$(known "$directory")" ]] || fail "O commit $OLD nao tem migrations em $directory: confira o commit; $after"
  unknown=$(LC_ALL=C comm -23 <(echo "$applied") <(known "$directory"))
  [[ -z "$unknown" ]] || fail "$file tem migration que a release $OLD nao conhece ($(paste -sd, <<<"$unknown")): a imagem anterior o recusaria. $after"
  echo "$file: integro, $(wc -l <<<"$applied") migrations, a ultima e $(tail -1 <<<"$applied"); todas conhecidas por $OLD."
}

# Uso: stage_database <banco> <app> <pasta de migrations>
stage_database() {
  local file=$1 app=$2 directory=$3 want have
  want=$(sha256sum < "$BANKS/$file" | cut -d' ' -f1)
  kubectl -n braid exec -i "pod/rollback-$app" -c rollback -- sh -c "umask 077; cat > /data/$file.rollback" < "$BANKS/$file"
  have=$(in_pod "rollback-$app" sh -c "sha256sum < /data/$file.rollback")
  [[ "${have%% *}" == "$want" ]] || fail "$file chegou diferente ao volume $app-data; nada foi trocado. Rode de novo."
  inspect_database "$file" "$app" "$directory" "/data/$file.rollback" "Use uma copia de antes da release; nada foi trocado."
}

# Uso: swap_database <banco> <app> <pasta de migrations>
swap_database() {
  local file=$1 app=$2 directory=$3 result
  result=$(in_pod "rollback-$app" sh -c "
    cd /data/
    if [ -e $file ] && [ ! -e $file-wal ] && [ ! -e $file-shm ] && [ \"\$(sha256sum < $file)\" = \"\$(sha256sum < $file.rollback)\" ]; then
      rm -f $file.rollback; echo igual
    else
      umask 077
      mkdir -p guardado-$STAMP
      for f in $file $file-wal $file-shm; do [ ! -e \$f ] || { mv \$f guardado-$STAMP/; chmod 600 guardado-$STAMP/\$f; }; done
      mv $file.rollback $file; echo trocado
    fi")
  if [[ "$result" == igual ]]; then
    echo "$file ja esta como a copia no volume $app-data."
  else
    echo "$file restaurado no volume $app-data; o anterior ficou em guardado-$STAMP/ do mesmo volume."
  fi
  # Depois da troca, o arquivo que a imagem anterior vai abrir e conferido de novo, no lugar onde ela o procura.
  inspect_database "$file" "$app" "$directory" "/data/$file" "O banco restaurado nao serve; o anterior esta em guardado-$STAMP/ do volume $app-data."
}

for app in api auth; do start_pod "$app"; done
for spec in "${DATABASES[@]}"; do
  read -r file app directory <<<"$spec"
  stage_database "$file" "$app" "$directory"
done
for spec in "${DATABASES[@]}"; do
  read -r file app directory <<<"$spec"
  swap_database "$file" "$app" "$directory"
done
echo "Bancos de volta. Falta voltar os Deployments (rollout undo) e subir as replicas, como no runbook."
