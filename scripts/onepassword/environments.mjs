/**
 * O unico lugar que diz quais variaveis cada Environment do 1Password tem (spec #430). Sem dependencias: o carregador, o
 * `secrets:push` (#455) e os testes leem daqui. A lista e fechada (#461): cada nome pertence a um Environment e so a ele.
 */
/** O que a API le: nada aqui e segredo (a publica do vault so tranca, ADR 0066). */
const API = Object.freeze(["VAULT_PUBLIC_KEY", "FREE_MODEL", "FREE_REQUEST_LIMIT"]);
const WORKER = Object.freeze(["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_VISION_MODEL", "FREE_REQUEST_LIMIT"]);

/** A lista fechada: o que cada Environment tem quando as specs terminarem. */
export const ENVIRONMENTS = Object.freeze({
  auth_prod: Object.freeze(["AUTH_KEY_ENCRYPTION_KEY"]),
  auth_dev: Object.freeze(["AUTH_KEY_ENCRYPTION_KEY", "ADMIN_PASSWORD"]),
  api_prod: API,
  api_dev: API,
  worker_prod: WORKER,
  worker_dev: WORKER,
  transcriber_prod: Object.freeze(["TRANSCRIBER_DEVICE_KEY", "HF_TOKEN"]),
  pipeline_prod: Object.freeze(["DEPLOY_REPORT_DEVICE_KEY"]),
});

/**
 * O que a API e o worker leem os dois: o modelo gratis e o limite de pedidos. Cada Environment tem o seu, e o valor tem de ser o
 * mesmo nos dois, senao a API ofereceria um uso gratis que o worker nao atende: o `pnpm dev` e o `secrets:push` conferem.
 */
export const SHARED_NAMES = Object.freeze(API.filter((name) => WORKER.includes(name)));

/** Os nomes em comum em que os dois Environments nao batem (valor diferente, ou so um tem). So nomes. */
export const divergentShared = (api, worker) => SHARED_NAMES.filter((name) => (api.get(name) ?? "").trim() !== (worker.get(name) ?? "").trim());

/** Os nomes que o carregador aceita de um Environment: os da lista fechada. Qualquer outro e ignorado. */
export const READABLE_NAMES = new Set(Object.values(ENVIRONMENTS).flat());

/**
 * Configuracao que nao e segredo e nunca vem do 1Password: enderecos, portas, ambiente, limites de senha, a pasta das
 * skills e os ajustes do transcritor. Em producao vem dos manifests (ops/production) e do Dockerfile do web; em
 * desenvolvimento, do .env.example, do .env.local e dos padroes do carregador. No computador do dono (transcritor e
 * pipeline, #459), o endereco publico do gateway vem de scripts/production-gateway.json, e um ajuste, do ambiente do
 * proprio servico (`Environment=` na unidade do systemd).
 */
export const VERSIONED_NAMES = Object.freeze([
  "NODE_ENV", "API_PORT", "API_HOST", "WEB_PORT", "AUTH_PORT", "AUTH_HOST",
  "AUTH_INTERNAL_PORT", "AUTH_INTERNAL_URL",
  "AUTH_CREDENTIAL_FILE", "AUTH_KUBERNETES_TOKEN_FILE", "AUTH_WORKER_TOKEN_ISSUER", "AUTH_WORKER_TOKEN_JWKS_URL",
  "AUTH_WORKER_NAMESPACE", "AUTH_WORKER_SERVICE_ACCOUNT",
  "BACKEND_URL", "API_SERVICE_URL", "AUTH_SERVICE_URL", "AUTH_WEB_APP_URL", "AGENT_LOCAL_BOX_URL",
  "AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS", "AUTH_PASSWORD_EMAIL_LIMIT", "AUTH_PASSWORD_IP_LIMIT",
  "AUTH_PASSWORD_WINDOW_SECONDS", "AGENT_FILES_DIR", "MCP_PUBLIC_URL",
  "TRANSCRIBER_API_URL", "DEPLOY_REPORT_API_URL", "TRANSCRIBER_MAX_DURATION_HOURS", "TRANSCRIBER_MAX_AUDIO_MB",
  "TRANSCRIBER_CACHE_DIR", "TRANSCRIBER_CACHE_DAYS", "TRANSCRIBER_POLL_SECONDS",
]);

/**
 * A chave de acesso do dono da maquina (ADR 0037): o `claude_code` e o box local so servem a pessoa a quem ela pertence, e o auth
 * diz quem e. E segredo, mas nao e de nenhum Environment nem de manifesto: fica so no `.env.local` da maquina (em desenvolvimento,
 * `scripts/worktree/provision-env.sh` a cria para o admin da worktree), e em producao ninguem a define, entao o `claude_code` e o
 * box local ficam desligados. Nunca entra em `ENVIRONMENTS`, em `VERSIONED_NAMES` nem em `ops/production`.
 */
export const OWNER_KEY_NAME = "BRAID_OWNER_ACCESS_KEY";

/** Os segredos que so existem no `.env.local` de cada maquina: nem do 1Password, nem versionados, nem de um manifesto. */
export const LOCAL_SECRET_NAMES = Object.freeze([OWNER_KEY_NAME]);
