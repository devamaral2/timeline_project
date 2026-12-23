#!/usr/bin/env bash
# Ensaio de restauracao (docs/runbook/restaurar-backup.md): abre o pacote de um backup numa pasta temporaria, confere o
# que ha dentro, a integridade de cada banco e a listagem da pasta das skills e dos agentes, e apaga tudo na saida. Nao toca no cluster nem nos bancos em uso.
# Uso: restore-check.sh <pasta com bundle.tar.gz.enc e bundle.tar.gz.enc.sha256>
set -euo pipefail
umask 077

fail() { echo "$1" >&2; exit 1; }

DIR=${1:-}
[[ -n "$DIR" && -f "$DIR/bundle.tar.gz.enc" && -f "$DIR/bundle.tar.gz.enc.sha256" ]] \
  || { echo "uso: restore-check.sh <pasta com bundle.tar.gz.enc e bundle.tar.gz.enc.sha256>" >&2; exit 2; }
PASSPHRASE_FILE=${BACKUP_PASSPHRASE_FILE:-/opt/braid/private/backup-passphrase}
test -r "$PASSPHRASE_FILE" || fail "Arquivo de passphrase do backup ausente"
# A imagem da API da release no ar, que tem o `node:sqlite`. `RESTORE_CHECK_IMAGE` troca.
IMAGE=${RESTORE_CHECK_IMAGE:-braid-api:$(grep -oE '[0-9a-f]{40}' /opt/braid/release.env | head -1)}

# O .sha256 guarda o caminho onde o pacote nasceu: so o resumo e comparado, para valer tambem numa copia.
[[ "$(sha256sum < "$DIR/bundle.tar.gz.enc" | cut -d' ' -f1)" == "$(cut -d' ' -f1 "$DIR/bundle.tar.gz.enc.sha256")" ]] \
  || fail "O pacote nao confere com o .sha256"

# O HMAC-SHA256 e a autenticacao do pacote inteiro: e conferido ANTES de decifrar. Pacotes antigos, de antes da ADR 0085,
# nao tem .hmac: so o aviso abaixo e o .sha256 os protegem, e o runbook manda abri-los com o script antigo do historico do git.
if [[ -f "$DIR/bundle.tar.gz.enc.hmac" ]]; then
  EXPECTED=$(awk 'NF {print $NF}' "$DIR/bundle.tar.gz.enc.hmac")
  ACTUAL=$(openssl dgst -sha256 -mac HMAC -macopt key:file:"$PASSPHRASE_FILE" "$DIR/bundle.tar.gz.enc" | awk '{print $NF}')
  [[ -n "$EXPECTED" && "$ACTUAL" == "$EXPECTED" ]] \
    || fail "O pacote nao passou na autenticacao (HMAC) antes de decifrar: o arquivo foi alterado ou a passphrase nao confere"
else
  echo "AVISO: pacote antigo sem autenticacao (HMAC); ele so pode ser aberto com o script antigo do historico do git, depois do .sha256." >&2
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$PASSPHRASE_FILE" -in "$DIR/bundle.tar.gz.enc" \
  | tar -xzf - -C "$WORK" || fail "Nao consegui abrir o pacote: confira a passphrase"

shopt -s nullglob
BANKS=("$WORK"/backups/*)
[[ ${#BANKS[@]} -eq 1 ]] || fail "O pacote nao tem a pasta dos bancos"
for name in env.sh k8s; do [[ -e "$WORK/$name" ]] || fail "No pacote falta $name"; done
for name in api.sqlite agents.sqlite auth.sqlite; do [[ -f "${BANKS[0]}/$name" ]] || fail "No pacote falta $name"; done
OLD=("$WORK/private" "${BANKS[0]}"/*secret*.yaml)
if [[ -d "${OLD[0]}" || ${#OLD[@]} -gt 1 ]]; then
  echo "AVISO: este e um pacote antigo, com credenciais dentro. Faca um backup novo e decida o que fazer com este." >&2
fi

docker run --rm --user "$(id -u):$(id -g)" -v "${BANKS[0]}:/restore" "$IMAGE" node -e '
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  for (const name of process.argv.slice(1)) {
    const db = new DatabaseSync("/restore/" + name, { readOnly: true });
    const check = db.prepare("PRAGMA integrity_check").get().integrity_check;
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = ?").all("table").map((row) => row.name);
    let rows = 0;
    for (const table of tables) rows += db.prepare(`SELECT count(*) AS n FROM "${table.replaceAll("\"", "\"\"")}"`).get().n;
    db.close();
    console.log(`${name}: ${check}, ${tables.length} ${tables.length === 1 ? "tabela" : "tabelas"}, ${rows} ${rows === 1 ? "linha" : "linhas"}`);
    if (check !== "ok" || tables.length === 0) process.exitCode = 1;
  }
' api.sqlite agents.sqlite auth.sqlite || fail "Um banco do pacote nao passou"

# A pasta das skills e dos agentes (agent-files.tar). Um pacote de antes de ela entrar no backup nao a tem: so avisa.
if [[ -f "${BANKS[0]}/agent-files.tar" ]]; then
  LISTING=$(tar -tf "${BANKS[0]}/agent-files.tar") || fail "O agent-files.tar do pacote nao abre"
  # Confinado a pasta: o que sai dela (caminho absoluto, `..`) nao e uma copia da pasta.
  OUTSIDE=$(grep -vE '^agent-files(/|$)' <<<"$LISTING" || true)
  [[ -z "$OUTSIDE" ]] || fail "O agent-files.tar tem entradas fora da pasta agent-files"
  ! grep -qE '(^|/)\.\.(/|$)' <<<"$LISTING" || fail "O agent-files.tar tem entradas com .."
  # A ADR 0005 proibe atalho (link) na pasta; a restauracao tambem os recusa.
  DETAILS=$(tar -tvf "${BANKS[0]}/agent-files.tar")
  ! grep -qE '^[lh]' <<<"$DETAILS" || fail "O agent-files.tar tem atalhos (link)"
  FILES=$(grep -vc '/$' <<<"$LISTING" || true)
  echo "agent-files.tar: ${FILES:-0} arquivo(s)"
else
  echo "AVISO: o pacote nao tem a pasta das skills e dos agentes (agent-files.tar): foi feito antes de ela entrar no backup, ou a pasta ainda nao existia." >&2
fi

# O volume do ai-memory (ADR 0085): um pacote novo o leva como ai-memory.tar.
if [[ -f "${BANKS[0]}/ai-memory.tar" ]]; then
  LISTING=$(tar -tf "${BANKS[0]}/ai-memory.tar") || fail "O ai-memory.tar do pacote nao abre"
  ! grep -qE '(^|/)\.\.(/|$)' <<<"$LISTING" || fail "O ai-memory.tar tem entradas com .."
  FILES=$(grep -vc '/$' <<<"$LISTING" || true)
  echo "ai-memory.tar: ${FILES:-0} arquivo(s)"
fi

if [[ -f "$WORK/release.env" ]]; then
  echo "Release do pacote: $(grep -oE '[0-9a-f]{40}' "$WORK/release.env" | head -1)"
fi
echo "Ensaio concluido: o pacote abre e os bancos estao integros."
