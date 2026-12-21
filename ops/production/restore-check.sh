#!/usr/bin/env bash
# Ensaio de restauracao (docs/runbook/restaurar-backup.md): abre o pacote de um backup numa pasta temporaria, confere o
# que ha dentro e a integridade de cada banco, e apaga tudo na saida. Nao toca no cluster nem nos bancos em uso.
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
    const { n } = db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = ?").get("table");
    db.close();
    console.log(`${name}: ${check}, ${n} ${n === 1 ? "tabela" : "tabelas"}`);
    if (check !== "ok" || n === 0) process.exitCode = 1;
  }
' api.sqlite agents.sqlite auth.sqlite || fail "Um banco do pacote nao passou"

if [[ -f "$WORK/release.env" ]]; then
  echo "Release do pacote: $(grep -oE '[0-9a-f]{40}' "$WORK/release.env" | head -1)"
fi
echo "Ensaio concluido: o pacote abre e os bancos estao integros."
