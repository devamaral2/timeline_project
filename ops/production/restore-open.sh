#!/usr/bin/env bash
# Abre o pacote de um backup numa pasta, depois de conferir o .sha256 e a assinatura (docs/runbook/restaurar-backup.md). Precisa so
# de bash, openssl, tar e do backup-lib.sh ao lado: serve num servidor novo, antes de o codigo e o Docker chegarem.
# Uso: restore-open.sh <pasta com o pacote> <pasta de destino, vazia ou ainda nao criada>
set -euo pipefail
umask 077
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

DIR=${1:-}
DESTINATION=${2:-}
[[ -n "$DIR" && -n "$DESTINATION" ]] || { echo "uso: restore-open.sh <pasta do pacote> <pasta de destino>" >&2; exit 2; }
mkdir -p "$DESTINATION"
[[ -z "$(ls -A "$DESTINATION")" ]] || { echo "O destino $DESTINATION nao esta vazio: nada foi aberto." >&2; exit 1; }
open_package "$DIR" "$DESTINATION"
echo "Pacote aberto em $DESTINATION"
