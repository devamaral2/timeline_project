#!/usr/bin/env bash
# Ensaio de restauracao (docs/runbook/restaurar-backup.md): abre o pacote de um backup numa pasta temporaria, confere o
# que ha dentro, a integridade de cada banco e a listagem da pasta das skills e dos agentes, e apaga tudo na saida. Nao toca no cluster nem nos bancos em uso.
# Uso: restore-check.sh [--copia-sem-assinatura] <pasta com bundle.tar.gz.enc, .sha256 e .hmac>
set -euo pipefail
umask 077

fail() { echo "$1" >&2; exit 1; }
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

UNSIGNED=nao
if [[ "${1:-}" == --copia-sem-assinatura ]]; then UNSIGNED=sim; shift; fi
DIR=${1:-}
[[ -n "$DIR" && -f "$DIR/bundle.tar.gz.enc" ]] \
  || { echo "uso: restore-check.sh [--copia-sem-assinatura] <pasta com bundle.tar.gz.enc, .sha256 e .hmac>" >&2; exit 2; }
require_passphrase || exit 1
# A imagem da API da release no ar, que tem o `node:sqlite`. `RESTORE_CHECK_IMAGE` troca.
IMAGE=${RESTORE_CHECK_IMAGE:-braid-api:$(grep -oE '[0-9a-f]{40}' /opt/braid/release.env | head -1)}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
open_package "$DIR" "$WORK" "$UNSIGNED" || exit 1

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
