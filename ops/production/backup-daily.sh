#!/usr/bin/env bash
# Rotina diaria do backup (ADR 0085): chama o backup.sh, leva o pacote cifrado para o destino de fora da VPS quando
# BACKUP_OFFSITE_DIR estiver configurado, aplica a retencao (7 diarios, 4 semanais, 3 mensais, sem apagar o mais novo nem
# um backup de deploy recente) e avisa numa falha quando BACKUP_ALERT_WEBHOOK estiver configurado. Sem os dois ultimos, o
# backup local continua funcionando e a falta aparece no resultado (`ultimo-resultado.txt`) e na saida. Configuracao:
# /opt/braid/backup.env (ops/production/backup.env.example).
set -euo pipefail
ROOT=/opt/braid
BACKUP_ENV=${BACKUP_ENV:-$ROOT/backup.env}
if [[ -f "$BACKUP_ENV" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$BACKUP_ENV"
  set +a
fi
# O backup.sh ao lado deste script: a pasta de onde o systemd o chama (a instalada em /opt/braid/bin, com o backup-lib.sh).
BACKUP_SCRIPT=${BACKUP_SCRIPT:-$(dirname "${BASH_SOURCE[0]}")/backup.sh}
BACKUP_ROOT=${BACKUP_ROOT:-$ROOT/backups}
OFFSITE=${BACKUP_OFFSITE_DIR:-}
ALERT=${BACKUP_ALERT_WEBHOOK:-}
RESULT="$BACKUP_ROOT/ultimo-resultado.txt"
KEEP_DAILY=7
KEEP_WEEKLY=4
KEEP_MONTHLY=3
PACKAGE_FILES=(bundle.tar.gz.enc bundle.tar.gz.enc.sha256 bundle.tar.gz.enc.hmac)

mkdir -p "$BACKUP_ROOT"

OFFSITE_NOTE="copia externa nao configurada (BACKUP_OFFSITE_DIR em $BACKUP_ENV)"
[[ -z "$OFFSITE" ]] || OFFSITE_NOTE="copia externa em $OFFSITE"
ALERT_NOTE="aviso nao configurado (BACKUP_ALERT_WEBHOOK em $BACKUP_ENV)"
[[ -z "$ALERT" ]] || ALERT_NOTE="aviso configurado"

# O que o dia disse, no arquivo e na saida: o que falta configurar aparece sempre, com sucesso ou nao.
# Uso: report <resultado>
report() { printf '%s; %s; %s\n' "$1" "$OFFSITE_NOTE" "$ALERT_NOTE" | tee "$RESULT"; }

notify() {
  local message=$1 payload
  if [[ -z "$ALERT" ]]; then
    echo "Aviso: nao configurado (BACKUP_ALERT_WEBHOOK em $BACKUP_ENV); $message" >&2
    return 0
  fi
  payload=$(printf '%s' "$message" | sed 's/\\/\\\\/g; s/"/\\"/g')
  if curl -fsS -m 20 -H 'content-type: application/json' --data "{\"text\":\"$payload\"}" "$ALERT" >/dev/null; then
    echo "Aviso: enviado"
  else
    echo "Aviso: falha ao enviar o webhook" >&2
  fi
}

# O backup.sh usa o proprio relogio UTC e imprime a pasta que criou na ultima linha.
if ! LOG=$(BACKUP_REASON=${BACKUP_REASON:-daily} bash "$BACKUP_SCRIPT" 2>&1); then
  printf '%s\n' "$LOG" >&2
  report "Backup local: falhou"
  notify "backup falhou"
  exit 1
fi
printf '%s\n' "$LOG"
STAMP_DIR=$(sed -n 's/^Backup para copiar: //p' <<<"$LOG" | tail -1)
if [[ -z "$STAMP_DIR" || ! -f "$STAMP_DIR/bundle.tar.gz.enc.hmac" ]]; then
  report "Backup local: falhou (nao achei o pacote assinado na saida do backup)"
  notify "backup nao gerou pacote"
  exit 1
fi
STAMP=${STAMP_DIR##*/}
echo "Backup local: ok $STAMP_DIR"

# Leva os tres arquivos e confere, byte a byte, o que chegou. Sem destino, nada a fazer.
copy_offsite() {
  local file
  # O destino ja tem de existir: um ponto de montagem que sumiu nao pode virar uma pasta comum no disco da VPS.
  [[ -d "$OFFSITE" ]] || return 1
  mkdir -p "$OFFSITE/$STAMP" || return 1
  for file in "${PACKAGE_FILES[@]}"; do
    cp -- "$STAMP_DIR/$file" "$OFFSITE/$STAMP/$file" || return 1
    cmp -s -- "$STAMP_DIR/$file" "$OFFSITE/$STAMP/$file" || return 1
  done
}
OFFSITE_FAILED=0
if [[ -n "$OFFSITE" ]]; then
  if copy_offsite; then
    echo "Copia externa: ok $OFFSITE/$STAMP"
  else
    OFFSITE_FAILED=1
    echo "Copia externa: falhou ($OFFSITE/$STAMP)" >&2
  fi
else
  echo "Copia externa: nao configurada (BACKUP_OFFSITE_DIR em $BACKUP_ENV)"
fi

# Retencao: de cada periodo (dia, semana ISO e mes, todos em UTC pelo carimbo) guarda os K mais recentes; o mais novo de todos e
# qualquer backup de deploy (.deploy) com ate 7 dias nunca saem. So entram na conta as pastas de carimbo que tem assinatura
# (as que este roteiro faz): copias feitas antes dela, e qualquer outro arquivo da pasta, nao sao tocados. Uma por vez com o
# backup.sh, que usa a mesma trava.
DELETE_COUNT=0
KEEP_COUNT=0
prune_backups() {
  local root=$1 dirs=() dir day week month epoch age_days newest now i
  local -A seen_day=() seen_week=() seen_month=() keep=()
  mapfile -t dirs < <(find "$root" -mindepth 2 -maxdepth 2 -name bundle.tar.gz.enc.hmac -printf '%h\n' \
    | sed 's|.*/||' | grep -E '^[0-9]{8}T[0-9]{6}Z$' | LC_ALL=C sort || true)
  [[ ${#dirs[@]} -gt 0 ]] || return 0
  newest=${dirs[-1]}
  # O relogio so se troca nos testes (BACKUP_NOW_EPOCH): a retencao depende do dia da semana e do mes.
  now=${BACKUP_NOW_EPOCH:-$(date -u +%s)}
  keep["$newest"]=1
  for ((i = ${#dirs[@]} - 1; i >= 0; i--)); do
    dir=${dirs[$i]}
    day=${dir:0:8}
    epoch=$(date -u -d "${dir:0:4}-${dir:4:2}-${dir:6:2} ${dir:9:2}:${dir:11:2}:${dir:13:2}" +%s) || { keep["$dir"]=1; continue; }
    week=$(date -u -d "@$epoch" +%G-%V)
    month=${dir:0:6}
    age_days=$(((now - epoch) / 86400))
    if [[ -f "$root/$dir/.deploy" && $age_days -le 7 ]]; then keep["$dir"]=1; fi
    if [[ -z "${seen_day[$day]+x}" && ${#seen_day[@]} -lt $KEEP_DAILY ]]; then
      seen_day[$day]=1
      keep["$dir"]=1
    fi
    if [[ -z "${seen_week[$week]+x}" && ${#seen_week[@]} -lt $KEEP_WEEKLY ]]; then
      seen_week[$week]=1
      keep["$dir"]=1
    fi
    if [[ -z "${seen_month[$month]+x}" && ${#seen_month[@]} -lt $KEEP_MONTHLY ]]; then
      seen_month[$month]=1
      keep["$dir"]=1
    fi
  done
  for dir in "${dirs[@]}"; do
    if [[ -n "${keep[$dir]+x}" ]]; then
      KEEP_COUNT=$((KEEP_COUNT + 1))
    else
      rm -rf "${root:?}/$dir"
      DELETE_COUNT=$((DELETE_COUNT + 1))
    fi
  done
}
exec 9< "$BACKUP_ROOT"
if flock -w "${BACKUP_LOCK_WAIT:-1800}" 9; then
  prune_backups "$BACKUP_ROOT"
  flock -u 9
  echo "Retencao: $KEEP_COUNT mantido(s), $DELETE_COUNT apagado(s)"
else
  echo "Retencao: adiada, outro backup segura a trava ha tempo demais" >&2
fi

RESULT_TEXT="Backup local: ok $STAMP_DIR; retencao: $KEEP_COUNT mantido(s), $DELETE_COUNT apagado(s)"
if [[ $OFFSITE_FAILED == 1 ]]; then
  report "$RESULT_TEXT; copia externa FALHOU"
  notify "a copia externa do backup falhou"
  exit 1
fi
report "$RESULT_TEXT"
