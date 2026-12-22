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

# A API (app.db e agents.db) e o auth em SQLite (ADR 0024 e 0025): copia consistente com o banco no ar (`VACUUM INTO`, nunca o arquivo e o
# `-wal` soltos), conferida com `integrity_check` antes de sair do pod. O primeiro deploy do SQLite ainda nao tem o arquivo.
# Uso: copy_sqlite <alvo do exec> <container> <variavel do caminho> <arquivo de saida>; devolve 3 quando o alvo nao tem
# banco. O pod da API tem a API e o worker (ADR 0058): o exec diz em qual entra.
copy_sqlite() {
  local target=$1 container=$2 variable=$3 output=$4
  timeout 600 kubectl -n braid exec "$target" -c "$container" -- env DB_VAR="$variable" node -e '
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const fs = process.getBuiltinModule("node:fs");
    const source = process.env[process.env.DB_VAR];
    if (!source || !fs.existsSync(source)) { console.error("sem banco SQLite"); process.exit(3); }
    const target = "/data/.backup.sqlite";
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
# de empacotar. Saem na saida, com sucesso ou nao. Os YAML de Secrets e o `braid.dump` sao de versoes antigas, que os
# deixavam soltos: este script nao os escreve mais, e os nomes ficam aqui so para limpar as pastas antigas.
PLAINTEXT=(api.sqlite agents.sqlite auth.sqlite agent-files.tar braid_auth.dump braid.dump globals.sql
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
  securityContext: {fsGroup: 1000}
  volumes:
    - name: data
      persistentVolumeClaim: {claimName: $app-data}
  containers:
    - name: backup
      image: "$image"
      imagePullPolicy: Never
      command: ["sleep", "1800"]
      env:
        - {name: $variable, value: "$path"}
      volumeMounts:
        - {name: data, mountPath: /data}
      resources:
        requests: {cpu: 50m, memory: 128Mi}
        limits: {cpu: 500m, memory: 512Mi}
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
# O Postgres foi desligado quando a API e o auth passaram a usar SQLite (ADR 0024 e 0025). Enquanto ele existir, o
# backup dele continua; sem o pod, o deploy nao para por causa de um banco que ja nao esta no ar.
POSTGRES_ARCHIVE=()
if kubectl -n braid get pod postgres-0 >/dev/null 2>&1; then
  timeout 1800 kubectl -n braid exec postgres-0 -- pg_dump -U postgres -d braid_auth -Fc > "$DEST/braid_auth.dump"
  # Sem `--no-role-passwords`, o resumo da senha de cada papel iria no pacote.
  timeout 600 kubectl -n braid exec postgres-0 -- pg_dumpall -U postgres --globals-only --no-role-passwords > "$DEST/globals.sql"
  POSTGRES_ARCHIVE=("backups/$STAMP/braid_auth.dump" "backups/$STAMP/globals.sql")
else
  echo "Postgres fora do ar; backup dele pulado." >&2
fi
# `pg_restore --list` le so o cabecalho e o TOC e sai sem consumir o resto do stdin.
# Com um dump maior que o buffer do stream, o `kubectl exec -i` fica esperando para
# sempre (travou o deploy de 2026-11-25). O `cat` le o arquivo inteiro antes da
# listagem, e o `timeout` impede que outro travamento segure o deploy por uma hora.
list_dump() {
  timeout 600 kubectl -n braid exec -i postgres-0 -- sh -c \
    'f=$(mktemp) || exit 1; cat > "$f" && pg_restore --list "$f"; rc=$?; rm -f "$f"; exit $rc' \
    < "$1"
}

if [[ ${#POSTGRES_ARCHIVE[@]} -gt 0 ]]; then
  list_dump "$DEST/braid_auth.dump" > "$DEST/auth-list.txt"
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
  "${SQLITE_ARCHIVE[@]}" "${POSTGRES_ARCHIVE[@]}" "${ARCHIVE_PATHS[@]}"

openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
  -pass "file:$PASSPHRASE_FILE" \
  -in "$DEST/bundle.tar.gz" -out "$DEST/bundle.tar.gz.enc"
sha256sum "$DEST/bundle.tar.gz.enc" > "$DEST/bundle.tar.gz.enc.sha256"
# Ja cifrado: as copias em claro saem agora, antes da limpeza das pastas antigas. O `trap` cobre a saida por falha.
remove_plaintext

# Pastas de antes desta limpeza ainda tem copias soltas. Cada uma so sai quando esta dentro do pacote cifrado da mesma
# pasta, conferido e aberto com a passphrase atual: assim a unica copia de alguma coisa nunca e apagada. Chamada depois
# de um `||`, onde o `set -e` nao vale: cada passo devolve o proprio erro. O pacote e o `.sha256` nunca sao apagados.
clean_old_backup() {
  local dir=$1 stamp=${1##*/} listing file rc=0
  [[ -f "$dir/bundle.tar.gz.enc" && -f "$dir/bundle.tar.gz.enc.sha256" ]] || return 1
  sha256sum -c --status "$dir/bundle.tar.gz.enc.sha256" || return 1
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
