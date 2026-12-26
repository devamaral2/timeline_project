#!/usr/bin/env bash
# Provisiona (ou reaproveita) o ambiente isolado de UMA worktree. Idempotente.
#
# Passos (nenhum e opcional):
#   1. .env.local com portas livres e dominio proprio
#   2. alias <slug>.braid.local: /etc/hosts + Caddy (HTTPS na 8443, CA local do Caddy)
#   3. node_modules integros (pnpm install reaplicado + binarios conferidos) e o hook de push da bateria
#   4. bancos SQLite da propria worktree: .data/api.sqlite (app.db), .data/agents.sqlite (agents.db) e
#      .data/auth.sqlite (ADR 0024 e 0025); nenhum Postgres
#   5. build das dependencias de workspace da API, do worker e do Auth e as migrations dos tres bancos
#   6. usuario admin (senha de ADMIN_PASSWORD) e a chave do transcritor (ADR 0029)
#   7. build, sonda de saude (bases, tabelas de jobs, admin) e servidores de dev (web, api, auth e o worker)
#   8. API respondendo, login de teste e link para abrir no navegador
#
# A fila de jobs de IA e a tabela `jobs` do banco da API (ADR 0013): nasce com as
# migrations e some com o arquivo, entao nao ha broker para subir nem fila a declarar.
#
# Uso: bash scripts/worktree/provision-env.sh   (de dentro da worktree;
#      via `pnpm worktree:provision`, que injeta o ambiente do 1Password)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

cd "$(worktree_root)"
ENV_FILE=".env.local"
CADDY_HTTPS_PORT="${CADDY_HTTPS_PORT:-8443}"
# Mesmo e-mail fixo do `create-admin` (apps/auth) e da worktree principal.
ADMIN_EMAIL="admin@admin.com"

MAIN_ROOT="$(main_worktree_root)"
if [ "$(worktree_root)" = "$MAIN_ROOT" ] && [ "${FORCE_MAIN:-}" != "1" ]; then
  echo "Esta e a worktree principal (${MAIN_ROOT})." >&2
  echo "Os scripts de worktree so provisionam worktrees secundarias, para nao" >&2
  echo "sobrescrever o .env.local que voce ja configura manualmente aqui." >&2
  echo "Se realmente quiser reprovisionar a principal, rode com FORCE_MAIN=1." >&2
  exit 1
fi

for var in ADMIN_PASSWORD; do
  if [ -z "${!var:-}" ]; then
    echo "$var precisa estar no Environment auth_dev do 1Password (rode via 'pnpm worktree:provision')." >&2
    exit 1
  fi
done

SLUG="$(worktree_slug)"
HOST="${SLUG}.braid.local"
# HTTPS: fora de `localhost` o navegador so libera geolocalizacao e afins em origem segura.
APP_URL="https://${HOST}:${CADDY_HTTPS_PORT}"

step() { printf '\n[%s/8] %s\n' "$1" "$2"; }

# --- 1. .env.local -----------------------------------------------------------
step 1 "Portas e .env.local da worktree '$SLUG'"
if [ -n "$(read_env_var "$ENV_FILE" COMPOSE_PROJECT_NAME)" ]; then
  echo "Este .env.local e do modelo antigo (Postgres proprio por worktree)." >&2
  echo "Remova o ambiente antigo com teardown ou apague o .env.local e rode de novo." >&2
  exit 1
fi
if [ -z "$(read_env_var "$ENV_FILE" WORKTREE_SLUG)" ]; then
  RESERVED_PORTS="$(reserved_ports | tr '\n' ' ')"
  export RESERVED_PORTS
  WEB_PORT="$(find_unreserved_port 3000)"
  RESERVED_PORTS="$RESERVED_PORTS $WEB_PORT"
  API_PORT="$(find_unreserved_port $((WEB_PORT + 1)))"
  RESERVED_PORTS="$RESERVED_PORTS $API_PORT"
  AUTH_PORT="$(find_unreserved_port $((API_PORT + 1)))"
  RESERVED_PORTS="$RESERVED_PORTS $AUTH_PORT"
  RESERVED_PORTS="$RESERVED_PORTS $AUTH_PORT"
  export RESERVED_PORTS
  MCP_PORT="$(find_mcp_port)"
  RESERVED_PORTS="$RESERVED_PORTS $MCP_PORT"
  export RESERVED_PORTS
  AGENT_BOX_PORT="$(find_agent_box_port)"
  RESERVED_PORTS="$RESERVED_PORTS $AGENT_BOX_PORT"
  export RESERVED_PORTS
  AUTH_INTERNAL_PORT="$(find_auth_internal_port)"
  # Este arquivo guarda so configuracao local derivada; os segredos continuam
  # vindo do 1Password. Com WORKTREE_SLUG, o carregador deriva das portas as URLs
  # entre os servicos.
  cat > "$ENV_FILE" <<EOT
WORKTREE_SLUG=${SLUG}
WEB_PORT=${WEB_PORT}
API_PORT=${API_PORT}
API_HOST=127.0.0.1
AUTH_PORT=${AUTH_PORT}
AUTH_HOST=127.0.0.1
AUTH_INTERNAL_PORT=${AUTH_INTERNAL_PORT}
MCP_PORT=${MCP_PORT}
AGENT_BOX_PORT=${AGENT_BOX_PORT}
AUTH_WEB_APP_URL=${APP_URL}
EOT
  echo "Escrevi $ENV_FILE."
else
  echo "Reaproveitando o $ENV_FILE existente."
  # Worktree criada antes da faixa do MCP: a porta muda para dentro dela. Os servidores caem antes, ainda com a
  # porta antiga, senao o MCP velho continuaria no ar (o start-dev so confere web, API e Auth).
  OLD_MCP_PORT="$(read_env_var "$ENV_FILE" MCP_PORT)"
  if [ "$(worktree_root)" != "$MAIN_ROOT" ] && ! mcp_port_in_range "$OLD_MCP_PORT"; then
    RESERVED_PORTS="$(reserved_ports | tr '\n' ' ')"
    export RESERVED_PORTS
    NEW_MCP_PORT="$(find_mcp_port)"
    bash "$SCRIPT_DIR/stop-dev.sh"
    set_env_var "$ENV_FILE" MCP_PORT "$NEW_MCP_PORT"
    echo "MCP_PORT movido de '${OLD_MCP_PORT:-vazio}' para ${NEW_MCP_PORT} (faixa ${MCP_PORT_FIRST}-${MCP_PORT_LAST})."
  fi
  # A porta do box do coder (AGENT_BOX_PORT, na faixa 3800-3899): worktree sem ela ganha uma da faixa.
  CURRENT_AGENT_BOX_PORT="$(read_env_var "$ENV_FILE" AGENT_BOX_PORT)"
  if [ "$(worktree_root)" != "$MAIN_ROOT" ] && ! agent_box_port_in_range "$CURRENT_AGENT_BOX_PORT"; then
    RESERVED_PORTS="$(reserved_ports | tr '\n' ' ')"
    export RESERVED_PORTS
    NEW_AGENT_BOX_PORT="$(find_agent_box_port)"
    set_env_var "$ENV_FILE" AGENT_BOX_PORT "$NEW_AGENT_BOX_PORT"
    echo "AGENT_BOX_PORT gravado: ${NEW_AGENT_BOX_PORT} (faixa ${AGENT_BOX_PORT_FIRST}-${AGENT_BOX_PORT_LAST})."
  fi
  # A porta interna do auth (ADR 0061, na faixa 3700-3799): worktree sem ela ganha uma da faixa. O auth no ar nao a abriu:
  # os servidores caem para subir de novo com ela.
  CURRENT_AUTH_INTERNAL_PORT="$(read_env_var "$ENV_FILE" AUTH_INTERNAL_PORT)"
  if [ "$(worktree_root)" != "$MAIN_ROOT" ] && ! auth_internal_port_in_range "$CURRENT_AUTH_INTERNAL_PORT"; then
    RESERVED_PORTS="$(reserved_ports | tr '\n' ' ')"
    export RESERVED_PORTS
    NEW_AUTH_INTERNAL_PORT="$(find_auth_internal_port)"
    bash "$SCRIPT_DIR/stop-dev.sh"
    set_env_var "$ENV_FILE" AUTH_INTERNAL_PORT "$NEW_AUTH_INTERNAL_PORT"
    echo "AUTH_INTERNAL_PORT gravado: ${NEW_AUTH_INTERNAL_PORT} (faixa ${AUTH_INTERNAL_PORT_FIRST}-${AUTH_INTERNAL_PORT_LAST})."
  fi
fi
WEB_PORT="$(read_env_var "$ENV_FILE" WEB_PORT)"
API_PORT="$(read_env_var "$ENV_FILE" API_PORT)"
AUTH_PORT="$(read_env_var "$ENV_FILE" AUTH_PORT)"
echo "web=$WEB_PORT api=$API_PORT auth=$AUTH_PORT"

# O carregador do 1Password le o .env.local ANTES deste script rodar; na
# primeira vez ele ainda nao existia e o ambiente herdado tem as portas e URLs
# da principal. Recarrega o ambiente (agora com o .env.local) uma unica vez.
if [ "${BRAID_ENV_RELOADED:-}" != "1" ]; then
  echo "Recarregando o ambiente com o .env.local da worktree..."
  BRAID_ENV_RELOADED=1 exec node scripts/onepassword/exec.mjs bash scripts/worktree/provision-env.sh
fi
# Trava: nunca migrar/criar admin se os caminhos nao apontam para os bancos desta worktree.
# O SQLite da API fica dentro da worktree; um API_DATABASE_PATH herdado apontaria para o de outra.
if [ -n "${API_DATABASE_PATH:-}" ]; then echo "API_DATABASE_PATH definido ('${API_DATABASE_PATH}'); a worktree usa o padrao .data/api.sqlite. Abortando." >&2; exit 1; fi
if [ -n "${AGENTS_DATABASE_PATH:-}" ]; then echo "AGENTS_DATABASE_PATH definido ('${AGENTS_DATABASE_PATH}'); a worktree usa o padrao .data/agents.sqlite. Abortando." >&2; exit 1; fi
if [ -n "${AUTH_DATABASE_PATH:-}" ]; then echo "AUTH_DATABASE_PATH definido ('${AUTH_DATABASE_PATH}'); a worktree usa o padrao .data/auth.sqlite. Abortando." >&2; exit 1; fi

# --- 2. alias no Caddy + /etc/hosts -------------------------------------------
step 2 "Alias ${HOST} (Caddy + /etc/hosts)"
bash "$SCRIPT_DIR/hosts.sh" sync
bash "$SCRIPT_DIR/caddy.sh" sync
bash "$SCRIPT_DIR/hosts.sh" check "$SLUG"

# --- 3. node_modules ---------------------------------------------------------
step 3 "node_modules"
pnpm install --frozen-lockfile --prefer-offline
missing=0
for bin in apps/web/node_modules/.bin/next apps/auth/node_modules/.bin/tsx apps/api/node_modules/.bin/tsx node_modules/.bin/turbo; do
  if [ ! -e "$bin" ]; then echo "Binario ausente apos o install: $bin" >&2; missing=1; fi
done
[ "$missing" -eq 0 ] || { echo "node_modules incompleto; investigue o pnpm install acima." >&2; exit 1; }
echo "node_modules integros."
# O pre-push que exige a bateria (ADR 0088). Um hook de outra origem nao e tocado: o script avisa e a criacao segue.
node scripts/gate/install-hook.mjs || true

# --- 4. bancos SQLite da worktree ------------------------------------------------
step 4 "Bancos SQLite em .data/ (API, agentes e Auth)"
mkdir -p .data
echo "API em .data/api.sqlite, agentes em .data/agents.sqlite e Auth em .data/auth.sqlite; as migrations do passo 5 criam os arquivos."

# --- 5. migrations -------------------------------------------------------------
step 5 "Migrations (API, agentes e Auth)"
# As migrations importam os pacotes de workspace pelo dist/, que nao existe numa
# worktree nova. O `^...` compila so as dependencias, na ordem certa, sem os apps.
pnpm turbo run build --filter='@repo/api^...' --filter='@repo/worker^...' --filter='@repo/auth^...'
# app.db e agents.db, nessa ordem e uma vez: a API e o worker so abrem os arquivos ja migrados (#350).
pnpm db:migrate
pnpm --filter @repo/auth run db:migrate

# Os bancos SQLite, lidos pelo `node:sqlite` (o CLI `sqlite3` nao e pre-requisito).
sqlite_value() {
  node -e 'const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    const row = db.prepare(process.argv[2]).get(...process.argv.slice(3));
    console.log(Object.values(row)[0]);' "$@"
}

# --- 6. admin ------------------------------------------------------------------
step 6 "Usuario admin ${ADMIN_EMAIL}"
pnpm --filter @repo/auth run create-admin
# Com a chave, o servico de transcricao desta maquina passa a atender os pedidos desta worktree.
bash "$SCRIPT_DIR/transcriber-key.sh"
# O dono da maquina (ADR 0037: o modelo `claude_code`, o box local): nao e um id, e a chave de acesso do admin desta worktree, no
# `.env.local`. Cada worktree tem o proprio banco do Auth, logo o proprio admin: sem a chave dele, o `claude_code` e o box local
# ficam desligados. A principal nao muda: o dono dela e a chave que a pessoa guarda.
if [ "$(worktree_root)" != "$MAIN_ROOT" ]; then
  OWNER_KEY_RESULT="$(bash "$SCRIPT_DIR/owner-key.sh" "$ADMIN_EMAIL")"
  printf '%s\n' "$OWNER_KEY_RESULT" | sed 1d
  # Os servidores que ja estavam no ar nao leram a chave nova: sobem de novo no passo 7.
  if [ "$(printf '%s\n' "$OWNER_KEY_RESULT" | head -1)" = "owner-key=issued" ]; then
    bash "$SCRIPT_DIR/stop-dev.sh"
  fi
fi

# --- 7. build, sonda e servidores ----------------------------------------------
step 7 "Build, sonda de saude e servidores de dev"
# web (next build de producao) e mobile (Android SDK) nao sao necessarios para o pnpm dev.
pnpm turbo run build --filter='!@repo/mobile' --filter='!@repo/web'

API_TABLES="$(sqlite_value .data/api.sqlite "SELECT count(*) FROM sqlite_schema WHERE type = 'table'")"
AGENT_TABLES="$(sqlite_value .data/agents.sqlite "SELECT count(*) FROM sqlite_schema WHERE type = 'table'")"
AUTH_TABLES="$(sqlite_value .data/auth.sqlite "SELECT count(*) FROM sqlite_schema WHERE type = 'table'")"
ADMIN_ROWS="$(sqlite_value .data/auth.sqlite "SELECT count(*) FROM users WHERE email = ?" "$ADMIN_EMAIL")"
# A fila dos agentes e do agents.db; o worker abre os dois arquivos e recusa um sem as tabelas.
AGENT_JOBS_TABLE="$(sqlite_value .data/agents.sqlite "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'agent_jobs'")"
if [ "$API_TABLES" -lt 1 ] || [ "$AGENT_TABLES" -lt 1 ] || [ "$AUTH_TABLES" -lt 1 ] || [ "$ADMIN_ROWS" -ne 1 ] || [ "$AGENT_JOBS_TABLE" -ne 1 ]; then
  echo "Sonda falhou: tabelas api=$API_TABLES agents=$AGENT_TABLES auth=$AUTH_TABLES admin=$ADMIN_ROWS agent_jobs=$AGENT_JOBS_TABLE." >&2
  exit 1
fi
echo "Sonda ok: bases prontas (api=${API_TABLES} tabelas, agents=${AGENT_TABLES} tabelas, auth=${AUTH_TABLES} tabelas), fila de jobs dos agentes e admin presentes."

bash "$SCRIPT_DIR/start-dev.sh"

# --- 8. verificacao final e link -------------------------------------------------
step 8 "Verificacao final: API, login (via Caddy) e link"
# start-dev so confere a porta aberta; aqui a API precisa responder HTTP de fato
# (sem sessao ela devolve 401, o que ja prova que subiu e validou o ambiente).
API_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "http://127.0.0.1:${API_PORT}/api/tasks" || true)"
case "$API_CODE" in
  000|5??) echo "API em 127.0.0.1:${API_PORT} devolveu HTTP ${API_CODE}. Veja .agents/runtime/dev.log." >&2; exit 1 ;;
esac
echo "API em 127.0.0.1:${API_PORT}: HTTP ${API_CODE}."
LOGIN_CODE="$(node -e 'process.stdout.write(JSON.stringify({email:process.argv[1],password:process.env.ADMIN_PASSWORD}))' "$ADMIN_EMAIL" \
  | curl -sS -o /dev/null -w '%{http_code}' --max-time 30 --resolve "${HOST}:${CADDY_HTTPS_PORT}:127.0.0.1" \
      --cacert "$(caddy_root_cert)" \
      -H 'content-type: application/json' -H "origin: ${APP_URL}" -d @- "${APP_URL}/api/session/login")"
if [ "$LOGIN_CODE" != "200" ]; then
  echo "Login de ${ADMIN_EMAIL} em ${APP_URL} devolveu HTTP ${LOGIN_CODE} (esperado 200)." >&2
  exit 1
fi
echo "Login de ${ADMIN_EMAIL} em ${APP_URL}: HTTP 200."

cat <<SUMMARY

Worktree '$SLUG' pronta e rodando.
  mudar de pasta: cd $(pwd)   (rode os proximos comandos de dentro da worktree)
  link:      ${APP_URL}
             (aviso de certificado no navegador? rode uma vez: pnpm caddy:trust)
  login:     ${ADMIN_EMAIL} (senha: ADMIN_PASSWORD de auth_dev)
  web/api/auth: ${WEB_PORT} / ${API_PORT} / ${AUTH_PORT}
  auth interno: $(read_env_var "$ENV_FILE" AUTH_INTERNAL_PORT) (token por execucao, so em 127.0.0.1; ADR 0061)
  mcp:       $(read_env_var "$ENV_FILE" MCP_PORT)
  box:       $(read_env_var "$ENV_FILE" AGENT_BOX_PORT) (box local do coder, MCP em /mcp; confere o token pelo JWKS do auth)
  bancos:    .data/api.sqlite e .data/auth.sqlite (SQLite)
  logs:      $(pwd)/.agents/runtime/dev.log
SUMMARY
