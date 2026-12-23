#!/usr/bin/env bash
# Rotina diaria do backup (ADR 0085): chama o backup.sh, leva o pacote cifrado para o destino de fora da VPS quando
# BACKUP_OFFSITE_DIR estiver configurado, aplica a retencao (7 diarios, 4 semanais, 3 mensais, sem apagar o mais novo nem
# um backup de deploy recente) e avisa numa falha quando BACKUP_ALERT_WEBHOOK estiver configurado. Sem os dois ultimos, o
# backup local continua funcionando e a falta aparece no resultado. Configuracao: /opt/braid/backup.env.
set -euo pipefail
ROOT=/opt/braid
BACKUP_ENV=${BACKUP_ENV:-$ROOT/backup.env}
if [[ -f "$BACKUP_ENV" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$BACKUP_ENV"
  set +a
fi
BACKUP_SCRIPT=${BACKUP_SCRIPT:-$ROOT/bin/backup.sh}
BACKUP_ROOT=${BACKUP_ROOT:-$ROOT/backups}
OFFSITE=${BACKUP_OFFSITE_DIR:-}
ALERT=${BACKUP_ALERT_WEBHOOK:-}
RESULT="$BACKUP_ROOT/ultimo-resultado.txt"
KEEP_DAILY=7
KEEP_WEEKLY=4
KEEP_MONTHLY=3

mkdir -p "$BACKUP_ROOT"
notify() {
  local message=$1
  if [[ -z "$ALERT" ]]; then
    echo "Aviso: nao configurado (BACKUP_ALERT_WEBHOOK em $BACKUP_ENV); $message" >&2
    return 0
  fi
  local payload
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
  echo "Backup local: falhou" | tee "$RESULT"
  notify "backup falhou"
  exit 1
fi
printf '%s\n' "$LOG"
STAMP_DIR=$(sed -n 's/^Backup para copiar: //p' <<<"$LOG" | tail -1)
if [[ -z "$STAMP_DIR" || ! -d "$STAMP_DIR" ]]; then
  STAMP_DIR=$(find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T[0-9]*Z' | LC_ALL=C sort | tail -1 || true)
fi
if [[ -z "$STAMP_DIR" || ! -d "$STAMP_DIR" ]]; then
  echo "Backup local: falhou (nao achei a pasta do pacote)" | tee "$RESULT"
  notify "backup nao gerou pacote"
  exit 1
fi
STAMP=${STAMP_DIR##*/}
echo "Backup local: ok $STAMP_DIR"

OFFSITE_STATUS="nao configurada"
if [[ -n "$OFFSITE" ]]; then
  if mkdir -p "$OFFSITE/$STAMP" &&
    cp "$STAMP_DIR/bundle.tar.gz.enc" "$STAMP_DIR/bundle.tar.gz.enc.sha256" "$STAMP_DIR/bundle.tar.gz.enc.hmac" "$OFFSITE/$STAMP/" &&
    for file in bundle.tar.gz.enc bundle.tar.gz.enc.sha256 bundle.tar.gz.enc.hmac; do
      cmp -s "$STAMP_DIR/$file" "$OFFSITE/$STAMP/$file" || exit 1
    done; then
    OFFSITE_STATUS="ok $OFFSITE/$STAMP"
  else
    OFFSITE_STATUS="falhou"
  fi
fi
if [[ -z "$OFFSITE" ]]; then
  echo "Copia externa: nao configurada (BACKUP_OFFSITE_DIR em $BACKUP_ENV)"
else
  echo "Copia externa: $OFFSITE_STATUS"
fi

# Retencao: de cada periodo (dia, semana ISO e mes), guarda as K mais recentes; o mais novo de todos e qualquer backup de
# deploy marcado com .deploy ha menos de 7 dias nunca saem. O que nao e pasta de carimbo nao e tocado.
DELETE_COUNT=0
KEEP_COUNT=0
prune_backups() {
  local root=$1
  local dirs=() dir stamp day week month age_days newest
  mapfile -t dirs < <(find "$root" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T[0-9]*Z' -printf '%f\n' | LC_ALL=C sort)
  [[ ${#dirs[@]} -gt 0 ]] || return 0
  newest=${dirs[-1]}
  local now
  now=$(date -u +%s)
  declare -A seen_day=() seen_week=() seen_month=() keep=()
  keep["$newest"]=1
  local i
  for ((i = ${#dirs[@]} - 1; i >= 0; i--)); do
    dir=${dirs[$i]}
    stamp=$dir
    day=${stamp:0:8}
    # Carimbo YYYYMMDDTHHMMSSZ em UTC.
    week=$(date -u -d "${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}" +%G-%V 2>/dev/null || echo "$day")
    month=${stamp:0:6}
    epoch=$(date -u -d "${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}" +%s 2>/dev/null || echo "$now")
    age_days=$(((now - epoch) / 86400))
    if [[ -f "$root/$dir/.deploy" && $age_days -le 7 ]]; then
      keep["$dir"]=1
    fi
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
prune_backups "$BACKUP_ROOT"
echo "Retencao: $KEEP_COUNT mantido(s), $DELETE_COUNT apagado(s)"

RESULT_TEXT="Backup local: ok $STAMP_DIR; copia externa: $OFFSITE_STATUS; retencao: $KEEP_COUNT mantido(s), $DELETE_COUNT apagado(s)"
if [[ "$OFFSITE_STATUS" == falhou ]]; then
  echo "Backup diario: a copia externa falhou" >&2
  printf '%s\n' "$RESULT_TEXT" | tee "$RESULT"
  notify "copia externa falhou"
  exit 1
fi
if [[ -n "$OFFSITE" ]]; then
  printf '%s\n' "$RESULT_TEXT" | tee "$RESULT"
else
  printf '%s\n' "$RESULT_TEXT" | tee "$RESULT"
fi
