#!/usr/bin/env bash
# Sobe web+api+auth+worker (pnpm dev) desta worktree em segundo plano e espera
# responderem. O worker nao escuta porta: conta quando o processo dele esta de pe e o log
# diz que ficou pronto. Idempotente: se tudo ja esta no ar, nao sobe de novo. O app para sozinho depois de um tempo sem uso
# (run-dev.sh).
#
# Com systemd, o app roda num escopo proprio em `braid-dev.slice`: nao morre junto com a sessao do agente que o subiu e tem
# teto de memoria, o de cada app aqui e o de todos somados em scripts/gate/agents-limit.sh.
#
# Uso: bash scripts/worktree/start-dev.sh   (de dentro da worktree)
# Variavel: BRAID_DEV_MEMORY (teto de um app; padrao 4G)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

cd "$(worktree_root)"
ENV_FILE=".env.local"
WEB_PORT="$(read_env_var "$ENV_FILE" WEB_PORT)"
API_PORT="$(read_env_var "$ENV_FILE" API_PORT)"
AUTH_PORT="$(read_env_var "$ENV_FILE" AUTH_PORT)"
# Na principal o .env.local nao fixa portas: valem os padroes dos apps.
if [ "$(worktree_root)" = "$(main_worktree_root)" ]; then
  : "${WEB_PORT:=3000}" "${API_PORT:=3001}" "${AUTH_PORT:=3002}"
fi
: "${WEB_PORT:?WEB_PORT ausente em .env.local}" "${API_PORT:?}" "${AUTH_PORT:?}"

listening() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
LOG=".agents/runtime/dev.log"
# O processo do worker de pe e o aviso de pronto no log desta subida (o log e refeito a cada `pnpm dev`).
worker_up() {
  node "$SCRIPT_DIR/dev-processes.mjs" worker "$PWD" 2>/dev/null && grep -q "Worker pronto" "$LOG" 2>/dev/null
}

if listening "$WEB_PORT" && listening "$API_PORT" && listening "$AUTH_PORT" && worker_up; then
  echo "Web, API, Auth e Worker ja estao no ar."
  exit 0
fi

mkdir -p .agents/runtime
echo "Subindo 'pnpm dev' (log: $LOG)..."
own_scope "braid-dev-$(worktree_slug)"
setsid nohup "${OWN_SCOPE[@]}" bash "$SCRIPT_DIR/run-dev.sh" "$WEB_PORT" "$AUTH_PORT" > "$LOG" 2>&1 < /dev/null &
pid=$!
echo "$pid" > .agents/runtime/dev.pid

for _ in $(seq 1 480); do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "O 'pnpm dev' terminou antes de os servidores subirem. Veja $LOG." >&2
    tail -n 30 "$LOG" >&2 || true
    exit 1
  fi
  if listening "$WEB_PORT" && listening "$API_PORT" && listening "$AUTH_PORT" && worker_up \
     && [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${WEB_PORT}/" || true)" != "000" ]; then
    echo "Web (${WEB_PORT}), API (${API_PORT}), Auth (${AUTH_PORT}) e Worker no ar."
    exit 0
  fi
  sleep 0.5
done
echo "Os servidores nao subiram a tempo. Veja $LOG." >&2
tail -n 30 "$LOG" >&2 || true
exit 1
