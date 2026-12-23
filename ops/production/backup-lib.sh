# O pacote do backup (ADR 0085): assinar, conferir e abrir, num lugar so. Quem carrega: backup.sh, restore-open.sh,
# restore-check.sh e restore-data.sh. So precisa de bash, coreutils, openssl, tar e gzip: abre um pacote num servidor novo, antes de haver Docker.
#
# Encrypt-then-MAC. A chave da assinatura sai do CONTEUDO da primeira linha do arquivo da passphrase (a mesma linha que o
# `-pass file:` da cifra le) por PBKDF2-SHA512 com um sal proprio, gravado no .hmac: e outra chave que a da cifra, e testar um
# palpite de passphrase custa as mesmas iteracoes. Nem a passphrase nem a chave aparecem em argumento de processo: o openssl as
# le do arquivo, e o HMAC e montado com o `printf` do proprio bash (`openssl ... -macopt hexkey:` mostraria a chave no `ps`).

PASSPHRASE_FILE=${BACKUP_PASSPHRASE_FILE:-/opt/braid/private/backup-passphrase}
SIGNATURE_FORMAT=braid-hmac-v1
PBKDF2_ITERATIONS=200000

require_passphrase() {
  local line=""
  [[ -r "$PASSPHRASE_FILE" ]] || { echo "Arquivo de passphrase do backup ausente: $PASSPHRASE_FILE" >&2; return 1; }
  IFS= read -r line < "$PASSPHRASE_FILE" || true
  [[ -n "$line" ]] || { echo "Arquivo de passphrase do backup vazio: $PASSPHRASE_FILE" >&2; return 1; }
}

# Uso: mac_key <sal em hexadecimal>
mac_key() {
  local key
  key=$(openssl enc -aes-256-cbc -pbkdf2 -md sha512 -iter "$PBKDF2_ITERATIONS" -S "$1" -pass "file:$PASSPHRASE_FILE" -P | sed -n 's/^key=//p') || return 1
  [[ ${#key} -eq 64 ]] || { echo "Nao deu para derivar a chave da assinatura" >&2; return 1; }
  printf '%s' "$key"
}

# Uso: hmac_sha256 <chave de 32 bytes em hexadecimal> <arquivo>
hmac_sha256() {
  local key=$1 file=$2 inner="" outer="" i byte escaped
  for ((i = 0; i < 64; i++)); do
    byte=${key:i*2:2}
    [[ -n "$byte" ]] || byte=00
    printf -v escaped '\\x%02x' $((16#$byte ^ 0x36))
    inner+=$escaped
    printf -v escaped '\\x%02x' $((16#$byte ^ 0x5c))
    outer+=$escaped
  done
  { printf '%b' "$outer"; { printf '%b' "$inner"; cat -- "$file"; } | openssl dgst -sha256 -binary; } | openssl dgst -sha256 | awk '{print $NF}'
}

# Uso: sign_package <pacote cifrado> <arquivo da assinatura>
sign_package() {
  local salt key mac
  salt=$(openssl rand -hex 8) || return 1
  key=$(mac_key "$salt") || return 1
  mac=$(hmac_sha256 "$key" "$1") || return 1
  printf '%s %s %s\n' "$SIGNATURE_FORMAT" "$salt" "$mac" > "$2"
}

# Uso: verify_signature <pacote cifrado> <arquivo da assinatura>. Falha se o pacote ou a passphrase nao sao os da assinatura.
verify_signature() {
  local format="" salt="" mac="" key actual
  [[ -f "$1" && -f "$2" ]] || return 1
  read -r format salt mac < "$2" || true
  [[ "$format" == "$SIGNATURE_FORMAT" && "$salt" =~ ^[0-9a-f]{16}$ && "$mac" =~ ^[0-9a-f]{64}$ ]] || return 1
  key=$(mac_key "$salt") || return 1
  actual=$(hmac_sha256 "$key" "$1") || return 1
  [[ "$actual" == "$mac" ]]
}

# O .sha256 guarda o caminho onde o pacote nasceu: so o resumo e comparado, para valer tambem numa copia.
matches_checksum() {
  [[ -f "$1" && -f "$1.sha256" ]] || return 1
  [[ "$(sha256sum < "$1" | cut -d' ' -f1)" == "$(cut -d' ' -f1 "$1.sha256")" ]]
}

# Uso: open_package <pasta do pacote> <destino> [<arquivo da assinatura>]
# Confere o .sha256 e a assinatura ANTES de decifrar, numa copia so deste usuario (o que esta na pasta de origem, que pode ser
# um disco de fora, nao muda entre a conferencia e a decifragem), e so entao abre no destino. Pacote sem assinatura e recusado:
# uma copia de antes da assinatura existir so abre com o script antigo, que esta no historico do git (docs/runbook/restaurar-backup.md).
open_package() {
  local dir=$1 destination=$2 signature=${3:-$1/bundle.tar.gz.enc.hmac} stage rc=0
  require_passphrase || return 1
  [[ -f "$dir/bundle.tar.gz.enc" ]] || { echo "Nao ha bundle.tar.gz.enc em $dir" >&2; return 1; }
  stage=$(mktemp -d "$destination/.pacote.XXXXXX") || return 1
  open_staged "$dir" "$signature" "$stage" "$destination" || rc=$?
  rm -rf "$stage"
  return "$rc"
}

# Chamada depois de um `||`, onde o `set -e` nao vale: cada passo devolve o proprio erro.
open_staged() {
  local dir=$1 signature=$2 stage=$3 destination=$4 bundle="$3/bundle.tar.gz.enc"
  cp -- "$dir/bundle.tar.gz.enc" "$bundle" || return 1
  cp -- "$dir/bundle.tar.gz.enc.sha256" "$bundle.sha256" 2>/dev/null || { echo "Falta o bundle.tar.gz.enc.sha256 em $dir" >&2; return 1; }
  matches_checksum "$bundle" || { echo "O pacote nao confere com o .sha256" >&2; return 1; }
  [[ -f "$signature" ]] || { echo "Pacote sem assinatura (bundle.tar.gz.enc.hmac): recusado antes de decifrar. Copia de antes da assinatura: abra com o script antigo do historico do git (docs/runbook/restaurar-backup.md)." >&2; return 1; }
  verify_signature "$bundle" "$signature" \
    || { echo "O pacote nao passou na autenticacao (HMAC) antes de decifrar: o arquivo foi alterado ou a passphrase nao confere" >&2; return 1; }
  openssl enc -d -aes-256-cbc -pbkdf2 -iter "$PBKDF2_ITERATIONS" -pass "file:$PASSPHRASE_FILE" -in "$bundle" \
    | tar -xzf - -C "$destination" || { echo "Nao consegui abrir o pacote: confira a passphrase" >&2; return 1; }
}

# Os bancos de um pacote aberto, com a imagem da API (tem o node:sqlite): `integrity_check`, tabelas e linhas de cada um, e a
# comparacao, tabela a tabela, com a contagem tirada da origem no momento da copia (`linhas.jsonl`, ao lado dos bancos).
CHECK_BANKS_JS='
  const fs = process.getBuiltinModule("node:fs");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const source = new Map();
  if (fs.existsSync("/restore/linhas.jsonl")) {
    for (const line of fs.readFileSync("/restore/linhas.jsonl", "utf8").split("\n").filter(Boolean)) {
      const entry = JSON.parse(line);
      source.set(entry.banco, entry.tabelas);
    }
  }
  const q = String.fromCharCode(34);
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  for (const name of process.argv.slice(1)) {
    const db = new DatabaseSync("/restore/" + name, { readOnly: true });
    const check = db.prepare("PRAGMA integrity_check").get().integrity_check;
    const counts = {};
    for (const row of db.prepare("SELECT name FROM sqlite_schema WHERE type = ? ORDER BY name").all("table")) {
      counts[row.name] = db.prepare("SELECT count(*) AS n FROM " + q + row.name.split(q).join(q + q) + q).get().n;
    }
    db.close();
    const tables = Object.keys(counts);
    const rows = Object.values(counts).reduce((total, n) => total + n, 0);
    const expected = source.get(name);
    const different = expected ? [...new Set([...tables, ...Object.keys(expected)])].filter((table) => expected[table] !== counts[table]) : [];
    const compared = !expected ? "" : different.length === 0 ? ", iguais as da origem" : ", DIFERENTES das da origem em " + different.join(", ");
    console.log(name + ": " + check + ", " + plural(tables.length, "tabela") + ", " + plural(rows, "linha") + compared);
    if (check !== "ok" || tables.length === 0 || different.length > 0) process.exitCode = 1;
  }
'

# Uso: check_banks <imagem> <pasta dos bancos do pacote aberto> <arquivo>...
check_banks() {
  local image=$1 dir=$2
  shift 2
  docker run --rm --pull=never --network none --user "$(id -u):$(id -g)" -v "$dir:/restore" "$image" node -e "$CHECK_BANKS_JS" "$@"
}

# O retrato do ai-memory (`ai-memory backup`: wiki/, db/memory.sqlite e, se houver, config.toml): o gzip inteiro, e nada fora
# disso, sem `..`, e com o banco. Uso: check_memory_snapshot <arquivo .tar.gz>
check_memory_snapshot() {
  local archive=$1 listing
  gzip -t "$archive" || { echo "O ai-memory.tar.gz do pacote esta cortado ou corrompido" >&2; return 1; }
  listing=$(tar -tzf "$archive") || { echo "O ai-memory.tar.gz do pacote nao abre" >&2; return 1; }
  if grep -qvE '^(wiki|db)(/|$)|^config\.toml$' <<<"$listing" || grep -qE '(^|/)\.\.(/|$)' <<<"$listing"; then
    echo "O ai-memory.tar.gz tem entradas que nao sao do ai-memory (ou com ..)" >&2
    return 1
  fi
  grep -qxF db/memory.sqlite <<<"$listing" || { echo "O ai-memory.tar.gz esta sem db/memory.sqlite" >&2; return 1; }
}

# Confere o retrato do pacote aberto e extrai so o banco para <pasta dos bancos>/ai-memory/, onde `check_banks` o abre.
# Uso: open_memory_snapshot <pasta dos bancos>
open_memory_snapshot() {
  local dir=$1 archive="$1/ai-memory.tar.gz"
  check_memory_snapshot "$archive" || return 1
  mkdir -p "$dir/ai-memory" || return 1
  tar -xzf "$archive" -C "$dir/ai-memory" db/memory.sqlite || { echo "O banco do ai-memory nao saiu do pacote" >&2; return 1; }
}

# O pod auxiliar que monta um volume `<claim>` para o backup e para a restauracao (ADR 0085): sem root, sem capacidades, raiz so
# de leitura, sem a conta de servico, e so um `sleep` para o `kubectl exec` entrar. Nenhuma rede: no namespace `braid` o padrao
# nega tudo (ADR 0086), e no `ai-memory` quem nega e `isolate_memory_helpers`. Rotulo `app: <rotulo>`, fora dos seletores dos
# Services. Uso: helper_pod_yaml <pod> <namespace> <rotulo> <container> <imagem> <Never|IfNotPresent> <volume> [<variavel> <valor>]
helper_pod_yaml() {
  local pod=$1 namespace=$2 label=$3 container=$4 image=$5 pull=$6 claim=$7 env=""
  [[ $# -lt 9 ]] || env="      env:
        - {name: $8, value: \"$9\"}"
  cat <<YAML
apiVersion: v1
kind: Pod
metadata:
  name: $pod
  namespace: $namespace
  labels: {app: $label}
spec:
  restartPolicy: Never
  activeDeadlineSeconds: 1800
  automountServiceAccountToken: false
  securityContext: {runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: {type: RuntimeDefault}}
  volumes:
    - name: data
      persistentVolumeClaim: {claimName: $claim}
    - name: tmp
      emptyDir: {sizeLimit: 1Gi}
  containers:
    - name: $container
      image: "$image"
      imagePullPolicy: $pull
      command: ["sleep", "1800"]
      securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
$env
      volumeMounts:
        - {name: data, mountPath: /data}
        - {name: tmp, mountPath: /tmp}
      resources:
        requests: {cpu: 50m, memory: 128Mi, ephemeral-storage: 16Mi}
        limits: {cpu: 500m, memory: 512Mi, ephemeral-storage: 2Gi}
YAML
}

# O namespace `ai-memory` so restringe quem entra no ai-memory (ADR 0086): um pod auxiliar ali nasceria com a rede livre. Antes
# de criar um, tudo o que entra e sai dos auxiliares e negado; o ai-memory (app: ai-memory) nao e selecionado.
isolate_memory_helpers() {
  kubectl apply -f - >&2 <<YAML
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: auxiliares-sem-rede
  namespace: ai-memory
spec:
  podSelector:
    matchExpressions:
      - {key: app, operator: In, values: [braid-backup, braid-restore]}
  policyTypes: [Ingress, Egress]
YAML
}
