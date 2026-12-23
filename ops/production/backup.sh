#!/usr/bin/env bash
# O pacote leva os bancos, a pasta das skills e dos agentes, os manifests e a configuracao, e nenhum segredo: nem Secret do cluster, nem arquivo de
# credencial (a pasta private/ inteira fica de fora). Quem restaura os repoe: docs/runbook/restaurar-backup.md.
set -euo pipefail

source /opt/braid/env.sh
umask 077
PASSPHRASE_FILE=${BACKUP_PASSPHRASE_FILE:-/opt/braid/private/backup-passphrase}
test -r "$PASSPHRASE_FILE" || { echo "Arquivo de passphrase do backup ausente" >&2; exit 1; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DEST="/opt/braid/backups/$STAMP"
mkdir -p "$DEST"
if [[ ${BACKUP_REASON:-} == deploy ]]; then
  : > "$DEST/.deploy"
fi

# Autenticacao do pacote (encrypt-then-MAC): o HMAC-SHA256 e calculado sobre o pacote cifrado, com a passphrase como chave,
# e conferido ANTES de qualquer decrypt. O .sha256 continua sendo so o resumo de transporte.
backup_hmac() {
  openssl dgst -sha256 -mac HMAC -macopt key:file:"$PASSPHRASE_FILE" "$1" | awk '{print $NF}'
}
hmac_of_file() { awk 'NF {print $NF}' "$1"; }
release_image() {
  local sha
  [[ -f /opt/braid/release.env ]] || return 1
  sha=$(grep -oE '[0-9a-f]{40}' /opt/braid/release.env | head -1) || return 1
  [[ -n "$sha" ]] || return 1
  echo "braid-api:$sha"
}

# A API (app.db e agents.db) e o auth em SQLite (ADR 0024 e 0025): copia consistente com o banco no ar (`VACUUM INTO`, nunca o arquivo e o
# `-wal` soltos), conferida com `integrity_check` antes de sair do pod. O primeiro deploy do SQLite ainda nao tem o arquivo.
# Uso: copy_sqlite <alvo do exec> <container> <variavel do caminho> <arquivo de saida>; devolve 3 quando o alvo nao tem
# banco. O pod da API tem a API e o passo de migrations; o worker tem pod proprio (ADR 0071): o exec diz em qual entra.
copy_sqlite() {
  local target=$1 container=$2 variable=$3 output=$4
  timeout 600 kubectl -n braid exec "$target" -c "$container" -- env DB_VAR="$variable" node -e '
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const fs = process.getBuiltinModule("node:fs");
    const source = process.env[process.env.DB_VAR];
    if (!source || !fs.existsSync(source)) { console.error("sem banco SQLite"); process.exit(3); }
    const target = "/data/.backup.sqlite";
    // A copia dentro do volume, como os bancos, e so do usuario do servico.
    process.umask(0o077);
    fs.rmSync(target, { force: true });
    const db = new DatabaseSync(source, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 30000");
    db.prepare("VACUUM INTO ?").run(target);
    db.close();
    const copy = new DatabaseSync(target, { readOnly: true });
    const result = copy.prepare("PRAGMA integrity_check").get().integrity_check;
    copy.close();
    if (result !== "ok") { console.error("integrity_check: " + result); process.exit(1); }
  ' || return $?
  timeout 600 kubectl -n braid exec "$target" -c "$container" -- sh -c 'cat /data/.backup.sqlite && rm -f /data/.backup.sqlite' > "$DEST/$output"
}

# A pasta das skills e dos agentes (`AGENT_FILES_DIR`, ADR 0005) mora no volume da API, ao lado dos bancos, e so um tar dela
# a leva para o pacote. Mesma assinatura de `copy_sqlite`; devolve 3 quando o alvo nao tem a pasta (nunca foi criada). A
# listagem do tar confere que a copia nao saiu cortada.
copy_agent_files() {
  local target=$1 container=$2 variable=$3 output=$4
  timeout 600 kubectl -n braid exec "$target" -c "$container" -- env DIR_VAR="$variable" sh -c '
    dir=$(printenv "$DIR_VAR")
    if [ -z "$dir" ] || [ ! -d "$dir" ]; then echo "sem pasta de skills e agentes" >&2; exit 3; fi
    tar -C "$(dirname "$dir")" -cf - "$(basename "$dir")"
    # 1 e "um arquivo mudou enquanto era lido" (uma skill salva durante o backup): o tar sai inteiro. O resto e falha.
    status=$?
    [ "$status" -le 1 ] || exit "$status"
  ' > "$DEST/$output" || return $?
  tar -tf "$DEST/$output" > /dev/null || { echo "A copia de $variable saiu cortada" >&2; return 1; }
}

HELPER_POD=""
remove_helper() {
  [[ -z "$HELPER_POD" ]] || kubectl -n braid delete pod "$HELPER_POD" --ignore-not-found --wait=false >&2 || true
  HELPER_POD=""
}

# Os bancos so ficam em disco dentro do pacote cifrado. Estas sao as copias em claro que o script escreve na pasta antes
# de empacotar. Saem na saida, com sucesso ou nao. Os YAML de Secrets e os dumps do PostgreSQL (`braid_auth.dump`,
# `braid.dump`, `globals.sql`) sao de versoes antigas, que os deixavam soltos: este script nao os escreve mais (o PostgreSQL
# saiu, #461), e os nomes ficam aqui so para limpar as pastas antigas.
PLAINTEXT=(api.sqlite agents.sqlite auth.sqlite agent-files.tar ai-memory.tar braid_auth.dump braid.dump globals.sql
  timeline-secrets.yaml grafana-secret.yaml tunnel-secret.yaml)
remove_plaintext() {
  local file
  for file in "${PLAINTEXT[@]}" bundle.tar.gz; do rm -f "$DEST/$file"; done
}
cleanup() {
  remove_helper
  remove_plaintext
}
trap cleanup EXIT

# Sem container onde entrar (uma migration que falha na subida deixa o pod reiniciando), o backup parava o deploy e a
# correcao nunca era publicada. Um pod auxiliar monta o mesmo volume, com a imagem que o deployment ja usa, e faz a
# mesma copia. O deployment nao e tocado: quem troca o pod quebrado e o `kubectl apply` do deploy. O rotulo fica fora
# dos seletores dos Services. Sem `nodeName`: o PV do local-path ja prende o pod ao no do volume, e o ReadWriteOnce
# deixa dois pods do mesmo no monta-lo. Roda dentro de um `if`, onde o `set -e` nao vale: cada passo devolve o proprio
# erro. `copier` e `copy_sqlite` ou `copy_agent_files`.
copy_from_volume() {
  local copier=$1 app=$2 variable=$3 output=$4 image path rc=0
  local container="{.spec.template.spec.containers[?(@.name==\"$app\")]"
  image=$(kubectl -n braid get deployment "$app" -o jsonpath="$container.image}") || return 1
  path=$(kubectl -n braid get deployment "$app" -o jsonpath="$container.env[?(@.name==\"$variable\")].value}") || return 1
  # Sem o caminho, o pod auxiliar diria "sem banco" (ou "sem pasta") e o backup seria pulado.
  [[ -n "$image" && -n "$path" ]] || { echo "Deployment $app sem imagem ou sem $variable" >&2; return 1; }
  HELPER_POD="backup-$app"
  kubectl -n braid delete pod "$HELPER_POD" --ignore-not-found >&2 || return 1
  kubectl apply -f - >&2 <<YAML || return 1
apiVersion: v1
kind: Pod
metadata:
  name: $HELPER_POD
  namespace: braid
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
        - {name: $variable, value: "$path"}
      volumeMounts:
        - {name: data, mountPath: /data}
        - {name: tmp, mountPath: /tmp}
      resources:
        requests: {cpu: 50m, memory: 128Mi, ephemeral-storage: 16Mi}
        limits: {cpu: 500m, memory: 512Mi, ephemeral-storage: 2Gi}
YAML
  kubectl -n braid wait --for=condition=Ready "pod/$HELPER_POD" --timeout=300s >&2 || return 1
  "$copier" "pod/$HELPER_POD" backup "$variable" "$output" || rc=$?
  remove_helper
  return "$rc"
}

# Nenhuma replica pronta. Se o kubectl nao responde, nao se conclui nada e a falha original vale.
app_is_down() {
  local ready
  ready=$(kubectl -n braid get deployment "$1" -o jsonpath='{.status.readyReplicas}') || return 1
  [[ -z "$ready" || "$ready" == 0 ]]
}

# Uso: backup_item <copier> <deployment> <variavel do caminho> <arquivo de saida>; devolve 3 quando ainda nao ha o que
# copiar. `copier` e `copy_sqlite` ou `copy_agent_files`.
# Com a aplicacao no ar, uma copia que falha para o deploy: o volume so e usado quando ela esta fora do ar.
backup_item() {
  local copier=$1 app=$2 variable=$3 output=$4 rc=0
  # O container com o nome do app e o que tem o caminho no manifesto.
  "$copier" "deploy/$app" "$app" "$variable" "$output" || rc=$?
  if [[ $rc -eq 0 || $rc -eq 3 ]] || ! app_is_down "$app"; then
    return "$rc"
  fi
  echo "::warning title=Backup pelo volume::$app fora do ar (exec falhou com $rc); copiando o volume por um pod auxiliar." >&2
  copy_from_volume "$copier" "$app" "$variable" "$output"
}
backup_sqlite() { backup_item copy_sqlite "$@"; }
SQLITE_ARCHIVE=()
# O pod da API guarda dois arquivos (#350): o app.db (`api.sqlite`) e o agents.db (`agents.sqlite`), no mesmo volume.
for spec in "api API_DATABASE_PATH api.sqlite" "api AGENTS_DATABASE_PATH agents.sqlite" "auth AUTH_DATABASE_PATH auth.sqlite"; do
  read -r app variable output <<<"$spec"
  if backup_sqlite "$app" "$variable" "$output"; then
    SQLITE_ARCHIVE+=("backups/$STAMP/$output")
  else
    rc=$?
    [[ $rc -eq 3 ]] || { echo "Backup do SQLite de $app falhou ($rc)" >&2; exit 1; }
    echo "$app ainda sem banco SQLite ($output); backup dele pulado." >&2
  fi
done
# A pasta das skills e dos agentes sai do mesmo pod e entra no pacote como `agent-files.tar`. Sem a pasta (ainda nao criada),
# o backup segue e avisa, como com um banco que ainda nao existe.
if backup_item copy_agent_files api AGENT_FILES_DIR agent-files.tar; then
  SQLITE_ARCHIVE+=("backups/$STAMP/agent-files.tar")
else
  rc=$?
  [[ $rc -eq 3 ]] || { echo "Backup da pasta de skills e agentes falhou ($rc)" >&2; exit 1; }
  echo "A pasta de skills e agentes ainda nao existe (agent-files.tar); backup dela pulado." >&2
fi
# O volume do ai-memory entra como tar (o backup online do proprio programa nao e necessario para restaurar o volume):
# o dado e os arquivos de configuracao moram em /data no pod. Se o ai-memory nunca foi instalado, avisa e segue.
copy_ai_memory() {
  local output=$1
  kubectl -n ai-memory get deployment ai-memory >/dev/null 2>&1 || return 3
  timeout 600 kubectl -n ai-memory exec deploy/ai-memory -c ai-memory -- tar -C /data -cf - . > "$DEST/$output" || return 1
  tar -tf "$DEST/$output" >/dev/null || { echo "A copia do volume do ai-memory saiu cortada" >&2; return 1; }
}
if copy_ai_memory ai-memory.tar; then
  SQLITE_ARCHIVE+=("backups/$STAMP/ai-memory.tar")
else
  rc=$?
  [[ $rc -eq 3 ]] || { echo "Backup do volume do ai-memory falhou ($rc)" >&2; exit 1; }
  echo "O ai-memory ainda nao esta instalado (ai-memory.tar); backup dele pulado." >&2
fi
# So o que esta nesta lista entra. `private/` (token do 1Password, chave do repositorio, senhas geradas e a passphrase deste
# proprio pacote) fica de fora.
ARCHIVE_PATHS=(k8s bin env.sh k3s-version.txt monitoring-version.txt)
if [[ -f /opt/braid/release.env ]]; then
  ARCHIVE_PATHS+=(release.env)
fi

# Um Secret escrito a mao num arquivo de manifest tambem nao entra: o arquivo fica de fora, com aviso.
EXCLUDE=()
while IFS= read -r file; do
  EXCLUDE+=("--exclude=${file#/opt/braid/}")
  echo "::warning title=Manifest fora do backup::${file#/opt/braid/} tem um Secret e nao entrou no pacote." >&2
done < <(grep -rlE '^[[:space:]]*kind:[[:space:]]*Secret[[:space:]]*$' /opt/braid/k8s || true)

tar -C /opt/braid -czf "$DEST/bundle.tar.gz" "${EXCLUDE[@]}" \
  "${SQLITE_ARCHIVE[@]}" "${ARCHIVE_PATHS[@]}"

openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
  -pass "file:$PASSPHRASE_FILE" \
  -in "$DEST/bundle.tar.gz" -out "$DEST/bundle.tar.gz.enc"
sha256sum "$DEST/bundle.tar.gz.enc" > "$DEST/bundle.tar.gz.enc.sha256"
backup_hmac "$DEST/bundle.tar.gz.enc" > "$DEST/bundle.tar.gz.enc.hmac"
# Ja cifrado e autenticado: as copias em claro saem agora, antes da conferencia e da limpeza das pastas antigas. O `trap` cobre
# a saida por falha.
remove_plaintext

# O backup so conta como feito depois de o proprio roteiro abrir o pacote numa pasta temporaria e conferir a autenticacao, o
# tar, a integridade e a contagem de linhas de cada banco. A conferencia usa a imagem da API da release (o `node:sqlite`).
verify_own_package() {
  local dir=$1 rel work image
  local expected actual
  [[ -f "$dir/bundle.tar.gz.enc.hmac" ]] || { echo "Pacote sem HMAC" >&2; return 1; }
  actual=$(backup_hmac "$dir/bundle.tar.gz.enc")
  expected=$(hmac_of_file "$dir/bundle.tar.gz.enc.hmac")
  [[ -n "$expected" && "$actual" == "$expected" ]] || { echo "O pacote nao passou na autenticacao (HMAC) antes de decifrar" >&2; return 1; }
  sha256sum -c --status "$dir/bundle.tar.gz.enc.sha256" || { echo "O pacote nao confere com o .sha256" >&2; return 1; }
  image=$(release_image) || { echo "Sem release.env: nao ha imagem para conferir os bancos do backup" >&2; return 1; }
  work=$(mktemp -d)
  chmod 700 "$work"
  if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$PASSPHRASE_FILE" -in "$dir/bundle.tar.gz.enc" \
    | tar -xzf - -C "$work"; then
    rm -rf "$work"
    echo "O pacote nao abre" >&2
    return 1
  fi
  local sqlite=()
  for rel in "${SQLITE_ARCHIVE[@]}"; do
    [[ -f "$work/$rel" ]] || { rm -rf "$work"; echo "No pacote falta $rel" >&2; return 1; }
    case "$rel" in
      *.sqlite) sqlite+=("$rel") ;;
      *agent-files.tar|*ai-memory.tar) tar -tf "$work/$rel" >/dev/null || { rm -rf "$work"; echo "O arquivo $rel nao abre" >&2; return 1; } ;;
    esac
  done
  if [[ ${#sqlite[@]} -gt 0 ]]; then
    docker run --rm --user "$(id -u):$(id -g)" -v "$work:/restore" "$image" node -e '
      const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
      for (const name of process.argv.slice(1)) {
        const db = new DatabaseSync("/restore/" + name, { readOnly: true });
        const check = db.prepare("PRAGMA integrity_check").get().integrity_check;
        const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = ?").all("table").map((row) => row.name);
        let rows = 0;
        const q = String.fromCharCode(34);
        for (const table of tables) rows += db.prepare("SELECT count(*) AS n FROM " + q + table.split(q).join(q + q) + q).get().n;
        db.close();
        console.log(`${name}: ${check}, ${tables.length} ${tables.length === 1 ? "tabela" : "tabelas"}, ${rows} ${rows === 1 ? "linha" : "linhas"}`);
        if (check !== "ok" || tables.length === 0) process.exitCode = 1;
      }
    ' "${sqlite[@]}" >/dev/null || {
      rm -rf "$work"
      echo "Um banco do pacote nao passou na conferencia de integridade" >&2
      return 1
    }
  fi
  rm -rf "$work"
}
if ! verify_own_package "$DEST"; then
  rm -f "$DEST/bundle.tar.gz.enc" "$DEST/bundle.tar.gz.enc.sha256" "$DEST/bundle.tar.gz.enc.hmac"
  echo "Backup nao passou na propria conferencia; nada foi dado como feito." >&2
  exit 1
fi

# Pastas de antes desta limpeza ainda tem copias soltas. Cada uma so sai quando esta dentro do pacote cifrado da mesma
# pasta, conferido e aberto com a passphrase atual: assim a unica copia de alguma coisa nunca e apagada. Chamada depois
# de um `||`, onde o `set -e` nao vale: cada passo devolve o proprio erro. O pacote e o `.sha256` nunca sao apagados.
clean_old_backup() {
  local dir=$1 stamp=${1##*/} listing file rc=0
  [[ -f "$dir/bundle.tar.gz.enc" && -f "$dir/bundle.tar.gz.enc.sha256" ]] || return 1
  sha256sum -c --status "$dir/bundle.tar.gz.enc.sha256" || return 1
  if [[ -f "$dir/bundle.tar.gz.enc.hmac" ]]; then
    [[ "$(backup_hmac "$dir/bundle.tar.gz.enc")" == "$(hmac_of_file "$dir/bundle.tar.gz.enc.hmac")" ]] || return 1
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
