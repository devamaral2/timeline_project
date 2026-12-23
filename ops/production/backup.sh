#!/usr/bin/env bash
# O pacote leva os bancos, a pasta das skills e dos agentes, os manifests e a configuracao, e nenhum segredo: nem Secret do cluster, nem arquivo de
# credencial (a pasta private/ inteira fica de fora). Quem restaura os repoe: docs/runbook/restaurar-backup.md.
set -euo pipefail

source /opt/braid/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"
umask 077
require_passphrase || exit 1
BACKUPS=/opt/braid/backups
mkdir -p "$BACKUPS"
# Um backup de cada vez: o do deploy e o diario usam os mesmos pods auxiliares e o mesmo arquivo de passagem nos volumes. A
# trava e a propria pasta, que qualquer dos dois donos (root ou voce) consegue abrir.
exec 9< "$BACKUPS"
flock -w "${BACKUP_LOCK_WAIT:-1800}" 9 || { echo "Outro backup segura a trava ha tempo demais" >&2; exit 1; }
DEST=""
for _ in 1 2 3 4 5; do
  STAMP=$(date -u +%Y%m%dT%H%M%SZ)
  if mkdir "$BACKUPS/$STAMP" 2>/dev/null; then DEST="$BACKUPS/$STAMP"; break; fi
  sleep 1
done
[[ -n "$DEST" ]] || { echo "Nao deu para criar a pasta deste backup em $BACKUPS" >&2; exit 1; }

# Os bancos so ficam em disco dentro do pacote cifrado. Estas sao as copias em claro que o script escreve na pasta antes
# de empacotar. Saem na saida, com sucesso ou nao. Os YAML de Secrets e os dumps do PostgreSQL (`braid_auth.dump`,
# `braid.dump`, `globals.sql`) sao de versoes antigas, que os deixavam soltos: este script nao os escreve mais (o PostgreSQL
# saiu, #461), e os nomes ficam aqui so para limpar as pastas antigas.
PLAINTEXT=(api.sqlite agents.sqlite auth.sqlite agent-files.tar ai-memory.tar.gz ai-memory-raw.tar linhas.jsonl braid_auth.dump
  braid.dump globals.sql timeline-secrets.yaml grafana-secret.yaml tunnel-secret.yaml)
remove_plaintext() {
  local file
  for file in "${PLAINTEXT[@]}" bundle.tar.gz; do rm -f "$1/$file"; done
}
HELPER_POD=""
HELPER_NS=braid
remove_helper() {
  [[ -z "$HELPER_POD" ]] || kubectl -n "$HELPER_NS" delete pod "$HELPER_POD" --ignore-not-found --wait=false >&2 || true
  HELPER_POD=""
}
DONE=0
cleanup() {
  remove_helper
  remove_plaintext "$DEST"
  rm -rf "$DEST/.conferencia"
  # Um backup que nao terminou nao deixa pacote pela metade: so o que ele mesmo criou sai, e a pasta, se ficou vazia.
  if [[ $DONE != 1 ]]; then
    rm -f "$DEST/bundle.tar.gz.enc" "$DEST/bundle.tar.gz.enc.sha256" "$DEST/.assinatura" "$DEST/.deploy"
    rmdir "$DEST" 2>/dev/null || true
  fi
}
trap cleanup EXIT
if [[ ${BACKUP_REASON:-} == deploy ]]; then
  : > "$DEST/.deploy"
fi

release_image() {
  local sha
  [[ -f /opt/braid/release.env ]] || return 1
  sha=$(grep -oE '[0-9a-f]{40}' /opt/braid/release.env | head -1) || return 1
  [[ -n "$sha" ]] || return 1
  echo "braid-api:$sha"
}

# Uso: in_pod <namespace> <alvo> <container> <comando>...
in_pod() {
  local namespace=$1 target=$2 container=$3
  shift 3
  timeout 600 kubectl -n "$namespace" exec "$target" -c "$container" -- "$@"
}

# Traz um arquivo do pod para a pasta do backup e o apaga de la. O `exec` pode cortar a saida e terminar bem: o resumo tirado no
# pod tem de ser o do que chegou. Uso: fetch_from_pod <namespace> <alvo> <container> <caminho no pod> <arquivo de saida>
fetch_from_pod() {
  local namespace=$1 target=$2 container=$3 path=$4 output=$5 want have
  want=$(in_pod "$namespace" "$target" "$container" sh -c "sha256sum < $path") || return 1
  in_pod "$namespace" "$target" "$container" sh -c "cat $path" > "$DEST/$output" || return 1
  in_pod "$namespace" "$target" "$container" sh -c "rm -f $path" || true
  have=$(sha256sum < "$DEST/$output")
  [[ "${have%% *}" == "${want%% *}" ]] || { echo "A copia de $output chegou cortada ou diferente" >&2; return 1; }
}

# A API (app.db e agents.db) e o auth em SQLite (ADR 0024 e 0025): copia consistente com o banco no ar (nunca o arquivo e o
# `-wal` soltos). Uma transacao de leitura segura a mesma fotografia para a contagem de linhas e para o backup do SQLite, com o
# app escrevendo ao lado sem esperar; a copia e aberta, passa pelo `integrity_check` e tem de ter, tabela a tabela, as linhas da
# origem. A contagem vai no pacote (`linhas.jsonl`) e e conferida de novo quando ele e aberto.
# Uso: copy_sqlite <alvo do exec> <container> <variavel do caminho> <arquivo de saida>; devolve 3 quando o alvo nao tem
# banco. O pod da API tem a API e o passo de migrations; o worker tem pod proprio (ADR 0071): o exec diz em qual entra.
copy_sqlite() {
  local target=$1 container=$2 variable=$3 output=$4 counts
  counts=$(in_pod braid "$target" "$container" env DB_VAR="$variable" BANK="$output" node -e '
    const { DatabaseSync, backup } = process.getBuiltinModule("node:sqlite");
    const fs = process.getBuiltinModule("node:fs");
    const source = process.env[process.env.DB_VAR];
    if (!source || !fs.existsSync(source)) { console.error("sem banco SQLite"); process.exit(3); }
    const target = "/data/.backup.sqlite";
    // A copia dentro do volume, como os bancos, e so do usuario do servico.
    process.umask(0o077);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(target + suffix, { force: true });
    const q = String.fromCharCode(34);
    const count = (db) => Object.fromEntries(db.prepare("SELECT name FROM sqlite_schema WHERE type = ? ORDER BY name").all("table")
      .map((row) => [row.name, db.prepare("SELECT count(*) AS n FROM " + q + row.name.split(q).join(q + q) + q).get().n]));
    const fail = (message) => { console.error(message); process.exit(1); };
    const db = new DatabaseSync(source, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 30000");
    db.exec("BEGIN");
    const rows = count(db);
    backup(db, target).then(() => {
      db.exec("COMMIT");
      db.close();
      const copy = new DatabaseSync(target);
      // Um arquivo so, sem -wal ao lado.
      copy.exec("PRAGMA journal_mode = DELETE");
      const result = copy.prepare("PRAGMA integrity_check").get().integrity_check;
      const copied = count(copy);
      copy.close();
      if (result !== "ok") fail("integrity_check: " + result);
      if (JSON.stringify(copied) !== JSON.stringify(rows)) fail("as linhas da copia nao sao as da origem");
      console.log(JSON.stringify({ banco: process.env.BANK, tabelas: rows }));
    }).catch((error) => fail(error.message));
  ') || return $?
  fetch_from_pod braid "$target" "$container" /data/.backup.sqlite "$output" || return 1
  printf '%s\n' "$counts" >> "$DEST/linhas.jsonl"
}

# A pasta das skills e dos agentes (`AGENT_FILES_DIR`, ADR 0005) mora no volume da API, ao lado dos bancos, e so um tar dela
# a leva para o pacote. Mesma assinatura de `copy_sqlite`; devolve 3 quando o alvo nao tem a pasta (nunca foi criada).
copy_agent_files() {
  local target=$1 container=$2 variable=$3 output=$4
  in_pod braid "$target" "$container" env DIR_VAR="$variable" sh -c '
    dir=$(printenv "$DIR_VAR")
    if [ -z "$dir" ] || [ ! -d "$dir" ]; then echo "sem pasta de skills e agentes" >&2; exit 3; fi
    umask 077
    rm -f /data/.backup.agent-files.tar
    tar -C "$(dirname "$dir")" -cf /data/.backup.agent-files.tar "$(basename "$dir")"
    # 1 e "um arquivo mudou enquanto era lido" (uma skill salva durante o backup): o tar sai inteiro. O resto e falha.
    status=$?
    [ "$status" -le 1 ] || exit "$status"
  ' || return $?
  fetch_from_pod braid "$target" "$container" /data/.backup.agent-files.tar "$output" || return 1
  tar -tf "$DEST/$output" > /dev/null || { echo "A copia de $variable saiu cortada" >&2; return 1; }
}

# Sem container onde entrar (uma migration que falha na subida deixa o pod reiniciando), o backup parava o deploy e a
# correcao nunca era publicada. Um pod auxiliar monta o mesmo volume, com uma imagem que o cluster ja tem, e faz a
# mesma copia. O deployment nao e tocado: quem troca o pod quebrado e o `kubectl apply` do deploy. O rotulo fica fora
# dos seletores dos Services. Sem `nodeName`: o PV do local-path ja prende o pod ao no do volume, e o ReadWriteOnce
# deixa dois pods do mesmo no monta-lo. Roda dentro de um `if`, onde o `set -e` nao vale: cada passo devolve o proprio
# erro. Uso: start_helper <namespace> <app> <imagem> <variavel> <valor>; o volume e <app>-data.
start_helper() {
  local namespace=$1 app=$2 image=$3 variable=$4 value=$5
  HELPER_NS=$namespace
  HELPER_POD="backup-$app"
  kubectl -n "$namespace" delete pod "$HELPER_POD" --ignore-not-found >&2 || return 1
  kubectl apply -f - >&2 <<YAML || return 1
apiVersion: v1
kind: Pod
metadata:
  name: $HELPER_POD
  namespace: $namespace
  labels: {app: braid-backup}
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
    - name: backup
      image: "$image"
      imagePullPolicy: Never
      command: ["sleep", "1800"]
      securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
      env:
        - {name: $variable, value: "$value"}
      volumeMounts:
        - {name: data, mountPath: /data}
        - {name: tmp, mountPath: /tmp}
      resources:
        requests: {cpu: 50m, memory: 128Mi, ephemeral-storage: 16Mi}
        limits: {cpu: 500m, memory: 512Mi, ephemeral-storage: 2Gi}
YAML
  kubectl -n "$namespace" wait --for=condition=Ready "pod/$HELPER_POD" --timeout=300s >&2 || return 1
}

# Uso: copy_from_volume <copier> <deployment> <variavel do caminho> <arquivo de saida>
copy_from_volume() {
  local copier=$1 app=$2 variable=$3 output=$4 image path rc=0
  local container="{.spec.template.spec.containers[?(@.name==\"$app\")]"
  image=$(kubectl -n braid get deployment "$app" -o jsonpath="$container.image}") || return 1
  path=$(kubectl -n braid get deployment "$app" -o jsonpath="$container.env[?(@.name==\"$variable\")].value}") || return 1
  # Sem o caminho, o pod auxiliar diria "sem banco" (ou "sem pasta") e o backup seria pulado.
  [[ -n "$image" && -n "$path" ]] || { echo "Deployment $app sem imagem ou sem $variable" >&2; return 1; }
  start_helper braid "$app" "$image" "$variable" "$path" || return 1
  "$copier" "pod/$HELPER_POD" backup "$variable" "$output" || rc=$?
  remove_helper
  return "$rc"
}

# Nenhuma replica pronta. Se o kubectl nao responde, nao se conclui nada e a falha original vale.
# Uso: is_down <namespace> <deployment>
is_down() {
  local ready
  ready=$(kubectl -n "$1" get deployment "$2" -o jsonpath='{.status.readyReplicas}') || return 1
  [[ -z "$ready" || "$ready" == 0 ]]
}

# Uso: exists <namespace> <tipo> <nome>; escreve "sim" ou "nao", e falha quando o cluster nao responde (o que nao prova que nao ha).
exists() {
  local found
  found=$(kubectl -n "$1" get "$2" "$3" --ignore-not-found -o name) || return 1
  if [[ -n "$found" ]]; then echo sim; else echo nao; fi
}

# Uso: backup_item <copier> <deployment> <variavel do caminho> <arquivo de saida>; devolve 3 quando ainda nao ha o que
# copiar. `copier` e `copy_sqlite` ou `copy_agent_files`.
# Com a aplicacao no ar, uma copia que falha para o deploy: o volume so e usado quando ela esta fora do ar. Sem o Deployment e
# sem o volume (primeiro deploy, servidor novo), ainda nao ha o que copiar.
backup_item() {
  local copier=$1 app=$2 variable=$3 output=$4 rc=0 deployment volume
  # O container com o nome do app e o que tem o caminho no manifesto.
  "$copier" "deploy/$app" "$app" "$variable" "$output" || rc=$?
  [[ $rc -ne 0 && $rc -ne 3 ]] || return "$rc"
  deployment=$(exists braid deployment "$app") || return "$rc"
  if [[ "$deployment" == nao ]]; then
    volume=$(exists braid persistentvolumeclaim "$app-data") || return "$rc"
    [[ "$volume" == sim ]] || return 3
    echo "O volume $app-data existe sem o Deployment $app: aplique os manifestos antes, para o backup ler o volume." >&2
    return 1
  fi
  is_down braid "$app" || return "$rc"
  echo "::warning title=Backup pelo volume::$app fora do ar (exec falhou com $rc); copiando o volume por um pod auxiliar." >&2
  copy_from_volume "$copier" "$app" "$variable" "$output"
}

# A memoria de longo prazo (ADR 0085) e um SQLite em WAL ao lado de um wiki em git: um tar do volume no ar sairia rasgado. Com o
# servidor no ar, a copia e a do proprio programa (`ai-memory backup`: backup online do SQLite e o wiki parado enquanto ele le).
# Ela nao leva `raw/` (os registros das sessoes gerenciadas), copiado ao lado, nem `auth-tokens/` (credenciais).
# Uso: snapshot_memory <alvo do exec> <container>
snapshot_memory() {
  local target=$1 container=$2
  in_pod ai-memory "$target" "$container" sh -c '
    umask 077
    rm -rf /data/.braid-backup && mkdir /data/.braid-backup && ai-memory backup --to /data/.braid-backup/snapshot.tar.gz >&2
  ' || return 1
  fetch_memory "$target" "$container"
}

# Com o servidor parado nada escreve no volume: um pod auxiliar, com a imagem da API, faz o mesmo retrato. Devolve 3 quando o
# volume ainda nao tem banco.
snapshot_stopped_memory() {
  local target=$1 container=$2
  in_pod ai-memory "$target" "$container" sh -c '
    umask 077
    [ -f /data/db/memory.sqlite ] || exit 3
    rm -rf /data/.braid-backup && mkdir -p /data/.braid-backup/db || exit 1
    node -e "$1" || exit 1
    set -- -C /data/ wiki
    [ ! -f /data/config.toml ] || set -- "$@" config.toml
    tar -czf /data/.braid-backup/snapshot.tar.gz "$@" -C /data/.braid-backup db/memory.sqlite
  ' sh '
    const { DatabaseSync, backup } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync("/data/db/memory.sqlite");
    backup(db, "/data/.braid-backup/db/memory.sqlite").then(() => db.close()).catch((error) => { console.error(error.message); process.exit(1); });
  ' || return $?
  fetch_memory "$target" "$container"
}

fetch_memory() {
  local target=$1 container=$2 rc=0
  fetch_from_pod ai-memory "$target" "$container" /data/.braid-backup/snapshot.tar.gz ai-memory.tar.gz || return 1
  in_pod ai-memory "$target" "$container" sh -c '
    [ -d /data/raw ] || exit 3
    umask 077
    tar -C /data/ -cf /data/.braid-backup/raw.tar raw
    status=$?
    [ "$status" -le 1 ] || exit "$status"
  ' || rc=$?
  if [[ $rc -eq 0 ]]; then
    fetch_from_pod ai-memory "$target" "$container" /data/.braid-backup/raw.tar ai-memory-raw.tar || return 1
  elif [[ $rc -ne 3 ]]; then
    return 1
  fi
  in_pod ai-memory "$target" "$container" sh -c 'rm -rf /data/.braid-backup' || true
}

# Devolve 3 quando o ai-memory nunca foi instalado (nem Deployment nem volume).
copy_ai_memory() {
  local deployment volume image rc=0
  deployment=$(exists ai-memory deployment ai-memory) || return 1
  volume=$(exists ai-memory persistentvolumeclaim ai-memory-data) || return 1
  [[ "$deployment" == sim || "$volume" == sim ]] || return 3
  if [[ "$deployment" == sim ]] && ! is_down ai-memory ai-memory; then
    snapshot_memory deploy/ai-memory ai-memory
    return
  fi
  echo "::warning title=Backup pelo volume::ai-memory fora do ar; copiando o volume por um pod auxiliar." >&2
  image=$(kubectl -n braid get deployment api -o jsonpath='{.spec.template.spec.containers[?(@.name=="api")].image}') || return 1
  [[ -n "$image" ]] || { echo "Sem a imagem da API para o pod auxiliar do ai-memory" >&2; return 1; }
  isolate_memory_helpers || return 1
  start_helper ai-memory ai-memory "$image" AI_MEMORY_DATA_DIR /data || return 1
  snapshot_stopped_memory "pod/$HELPER_POD" backup || rc=$?
  remove_helper
  return "$rc"
}

ARCHIVED=()
MISSING=()
# O pod da API guarda dois arquivos (#350): o app.db (`api.sqlite`) e o agents.db (`agents.sqlite`), no mesmo volume.
for spec in "api API_DATABASE_PATH api.sqlite" "api AGENTS_DATABASE_PATH agents.sqlite" "auth AUTH_DATABASE_PATH auth.sqlite"; do
  read -r app variable output <<<"$spec"
  if backup_item copy_sqlite "$app" "$variable" "$output"; then
    ARCHIVED+=("$output")
  else
    rc=$?
    [[ $rc -eq 3 ]] || { echo "Backup do SQLite de $app falhou ($rc)" >&2; exit 1; }
    MISSING+=("$output")
    echo "$app ainda sem banco SQLite ($output); backup dele pulado." >&2
  fi
done
# A pasta das skills e dos agentes sai do mesmo pod e entra no pacote como `agent-files.tar`. Sem a pasta (ainda nao criada),
# o backup segue e avisa, como com um banco que ainda nao existe.
if backup_item copy_agent_files api AGENT_FILES_DIR agent-files.tar; then
  ARCHIVED+=(agent-files.tar)
else
  rc=$?
  [[ $rc -eq 3 ]] || { echo "Backup da pasta de skills e agentes falhou ($rc)" >&2; exit 1; }
  echo "A pasta de skills e agentes ainda nao existe (agent-files.tar); backup dela pulado." >&2
fi
if copy_ai_memory; then
  ARCHIVED+=(ai-memory.tar.gz)
  [[ ! -f "$DEST/ai-memory-raw.tar" ]] || ARCHIVED+=(ai-memory-raw.tar)
else
  rc=$?
  [[ $rc -eq 3 ]] || { echo "Backup do volume do ai-memory falhou ($rc)" >&2; exit 1; }
  echo "O ai-memory ainda nao esta instalado (ai-memory.tar.gz); backup dele pulado." >&2
fi
[[ ! -f "$DEST/linhas.jsonl" ]] || ARCHIVED+=(linhas.jsonl)
# So o que esta nesta lista entra. `private/` (token do 1Password, chave do repositorio, senhas geradas e a passphrase deste
# proprio pacote) fica de fora.
ARCHIVE_PATHS=(env.sh)
for path in k8s bin release.env k3s-version.txt monitoring-version.txt; do
  # Num servidor novo parte disso ainda nao existe.
  [[ ! -e "/opt/braid/$path" ]] || ARCHIVE_PATHS+=("$path")
done

# Um Secret escrito a mao num arquivo de manifest tambem nao entra: o arquivo fica de fora, com aviso.
EXCLUDE=()
while IFS= read -r file; do
  EXCLUDE+=("--exclude=${file#/opt/braid/}")
  echo "::warning title=Manifest fora do backup::${file#/opt/braid/} tem um Secret e nao entrou no pacote." >&2
done < <(grep -rlE '^[[:space:]]*kind:[[:space:]]*Secret[[:space:]]*$' /opt/braid/k8s 2>/dev/null || true)

tar -C /opt/braid -czf "$DEST/bundle.tar.gz" "${EXCLUDE[@]}" \
  "${ARCHIVED[@]/#/backups/$STAMP/}" "${ARCHIVE_PATHS[@]}"

openssl enc -aes-256-cbc -salt -pbkdf2 -iter "$PBKDF2_ITERATIONS" \
  -pass "file:$PASSPHRASE_FILE" \
  -in "$DEST/bundle.tar.gz" -out "$DEST/bundle.tar.gz.enc"
sha256sum "$DEST/bundle.tar.gz.enc" > "$DEST/bundle.tar.gz.enc.sha256"
# A assinatura so ganha o nome final depois da conferencia: sem o .hmac o pacote nao conta como backup.
sign_package "$DEST/bundle.tar.gz.enc" "$DEST/.assinatura"
# Ja cifrado: as copias em claro saem agora, antes da conferencia e da limpeza das pastas antigas. O `trap` cobre a saida por falha.
remove_plaintext "$DEST"

# A imagem da API que abre os bancos (o `node:sqlite`): a da release no ar; num servidor sem release.env, a do Deployment ou a
# que houver no Docker.
check_image() {
  local candidate
  for candidate in "${BACKUP_CHECK_IMAGE:-}" "$(release_image || true)" \
    "$(kubectl -n braid get deployment api -o jsonpath='{.spec.template.spec.containers[?(@.name=="api")].image}' 2>/dev/null || true)" \
    "$(docker images --filter reference=braid-api --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | head -1 || true)"; do
    if [[ -n "$candidate" ]] && docker image inspect "$candidate" >/dev/null 2>&1; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

# O backup so conta como feito depois de o proprio roteiro abrir o pacote como a restauracao o abre (assinatura antes de
# decifrar) e conferir os arquivos e, em cada banco, a integridade e as linhas contra as da origem.
# Chamada depois de um `!`, onde o `set -e` nao vale: cada passo devolve o proprio erro.
verify_own_package() {
  local work="$DEST/.conferencia" banks name image
  local -a found=()
  banks="$work/backups/$STAMP"
  mkdir "$work" || return 1
  open_package "$DEST" "$work" nao "$DEST/.assinatura" || return 1
  for name in "${ARCHIVED[@]}"; do
    [[ -f "$banks/$name" ]] || { echo "No pacote falta $name" >&2; return 1; }
    case "$name" in
      *.sqlite) found+=("$name") ;;
      *.tar) tar -tf "$banks/$name" >/dev/null || { echo "O arquivo $name nao abre" >&2; return 1; } ;;
      ai-memory.tar.gz)
        open_memory_snapshot "$banks" || return 1
        found+=(ai-memory/db/memory.sqlite)
        ;;
    esac
  done
  [[ ${#found[@]} -gt 0 ]] || return 0
  if ! image=$(check_image); then
    # Primeiro deploy: nenhuma imagem foi construida ainda, e so o ai-memory pode ja ter um banco.
    [[ ${#MISSING[@]} -eq 3 ]] || { echo "Sem imagem da API para conferir os bancos do backup" >&2; return 1; }
    echo "::warning title=Banco do ai-memory nao conferido::ainda nao ha imagem da API para abrir o banco do ai-memory; a assinatura e o arquivo foram conferidos." >&2
    return 0
  fi
  check_banks "$image" "$banks" "${found[@]}" || { echo "Um banco do pacote nao passou na conferencia de integridade e de linhas" >&2; return 1; }
}
if ! verify_own_package; then
  echo "Backup nao passou na propria conferencia; nada foi dado como feito." >&2
  exit 1
fi
rm -rf "$DEST/.conferencia"
mv "$DEST/.assinatura" "$DEST/bundle.tar.gz.enc.hmac"
DONE=1
[[ ${#MISSING[@]} -eq 0 ]] || echo "Bancos fora do pacote: ${MISSING[*]}"

# Pastas de antes desta limpeza ainda tem copias soltas. Cada uma so sai quando esta dentro do pacote cifrado da mesma
# pasta, conferido e aberto com a passphrase atual: assim a unica copia de alguma coisa nunca e apagada. Chamada depois
# de um `||`, onde o `set -e` nao vale: cada passo devolve o proprio erro. O pacote e o `.sha256` nunca sao apagados.
clean_old_backup() {
  local dir=$1 stamp=${1##*/} listing file rc=0
  [[ -f "$dir/bundle.tar.gz.enc" && -f "$dir/bundle.tar.gz.enc.sha256" ]] || return 1
  sha256sum -c --status "$dir/bundle.tar.gz.enc.sha256" || return 1
  if [[ -f "$dir/bundle.tar.gz.enc.hmac" ]]; then
    verify_signature "$dir/bundle.tar.gz.enc" "$dir/bundle.tar.gz.enc.hmac" || return 1
  fi
  listing=$(openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$PASSPHRASE_FILE" \
    -in "$dir/bundle.tar.gz.enc" 2>/dev/null | tar -tzf - 2>/dev/null) || return 1
  rm -f "$dir/bundle.tar.gz"
  for file in "${PLAINTEXT[@]}"; do
    [[ -e "$dir/$file" ]] || continue
    if grep -qxF "backups/$stamp/$file" <<<"$listing"; then rm -f "$dir/$file"; else rc=1; fi
  done
  return "$rc"
}
has_plaintext() {
  local file
  for file in "${PLAINTEXT[@]}" bundle.tar.gz; do [[ ! -e "$1/$file" ]] || return 0; done
  return 1
}
for dir in /opt/braid/backups/[0-9]*T[0-9]*Z; do
  [[ -d "$dir" && "$dir" != "$DEST" ]] || continue
  has_plaintext "$dir" || continue
  clean_old_backup "$dir" || echo "::warning title=Backup antigo mantido::${dir##*/}: ha arquivos que o pacote cifrado nao cobre; confira na VPS." >&2
done
printf 'Backup para copiar: %s\n' "$DEST"
