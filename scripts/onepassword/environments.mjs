/**
 * O unico lugar que diz quais variaveis cada Environment do 1Password tem (spec #430). Sem dependencias: o carregador, o
 * `secrets:push` (#455) e os testes leem daqui.
 */
const WORKER = Object.freeze(["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_REQUEST_LIMIT"]);

/** A lista fechada: o que cada Environment tem quando as specs terminarem. */
export const ENVIRONMENTS = Object.freeze({
  auth_prod: Object.freeze(["AUTH_KEY_ENCRYPTION_KEY"]),
  auth_dev: Object.freeze(["AUTH_KEY_ENCRYPTION_KEY", "ADMIN_PASSWORD"]),
  worker_prod: WORKER,
  worker_dev: WORKER,
  transcriber_prod: Object.freeze(["TRANSCRIBER_DEVICE_KEY", "HF_TOKEN"]),
  pipeline_prod: Object.freeze(["DEPLOY_REPORT_DEVICE_KEY"]),
});

/**
 * O que a API le de `worker_prod` e `worker_dev` sem ser segredo: o `secrets:push` a entrega num ConfigMap dela, sem a
 * chave do vault nem a do modelo.
 */
export const API_COPY = Object.freeze(["FREE_MODEL", "FREE_REQUEST_LIMIT"]);

/**
 * Ainda em uso e fora da lista final: continuam chegando pelo Environment de antes. A chave e a issue que os tira; o
 * ultimo ticket da #430 (#461) so fecha com este objeto vazio.
 */
export const IN_TRANSITION = Object.freeze({
  431: Object.freeze([
    "AUTH_INTERNAL_SERVICE_KEY", "AGENT_RUN_TOKEN_SECRET", "AGENT_BOX_MASTER_SECRET", "BOX_CONTROLLER_TOKEN",
    "MCP_TOKEN", "MCP_OWNER_USER_ID", "BRAID_MCP_TOKEN",
  ]),
  432: Object.freeze(["BONSAI_URL", "BONSAI_TOKEN", "AGENT_INJECTION_GUARD"]),
  434: Object.freeze([
    "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
    "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL",
  ]),
  435: Object.freeze(["COMPOSIO_API_KEY"]),
  // O dono das notas de skills (decisao 3 na #430) e o que sobrou do Postgres antigo.
  461: Object.freeze([
    "AGENT_CONFIG_OWNER_USER_ID", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB", "DATABASE_URL",
    "AUTH_DATABASE_URL", "AUTH_TEST_DATABASE_URL",
  ]),
});

/** Os nomes que o carregador aceita de um Environment. Qualquer outro e ignorado. */
export const READABLE_NAMES = new Set([...Object.values(ENVIRONMENTS), ...Object.values(IN_TRANSITION)].flat());

/**
 * Configuracao que nao e segredo e nunca vem do 1Password: enderecos, portas, ambiente, limites de senha, a pasta das
 * skills e os ajustes do transcritor. Em producao vem dos manifests (ops/production) e do Dockerfile do web; em
 * desenvolvimento, do .env.example, do .env.local e dos padroes do carregador. No computador do dono (transcritor e
 * pipeline, #459), o endereco publico do gateway vem de scripts/production-gateway.json, e um ajuste, do ambiente do
 * proprio servico (`Environment=` na unidade do systemd).
 */
export const VERSIONED_NAMES = Object.freeze([
  "NODE_ENV", "API_PORT", "API_HOST", "WEB_PORT", "AUTH_PORT", "AUTH_HOST", "POSTGRES_HOST_PORT",
  "AUTH_INTERNAL_PORT", "AUTH_INTERNAL_URL",
  "AUTH_CREDENTIAL_FILE", "AUTH_KUBERNETES_TOKEN_FILE", "AUTH_WORKER_TOKEN_ISSUER", "AUTH_WORKER_TOKEN_JWKS_URL",
  "AUTH_WORKER_NAMESPACE", "AUTH_WORKER_SERVICE_ACCOUNT",
  "BACKEND_URL", "API_SERVICE_URL", "AUTH_SERVICE_URL", "AUTH_WEB_APP_URL", "BRAID_MCP_URL", "AGENT_LOCAL_BOX_URL",
  "AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS", "AUTH_PASSWORD_EMAIL_LIMIT", "AUTH_PASSWORD_IP_LIMIT",
  "AUTH_PASSWORD_WINDOW_SECONDS", "AGENT_FILES_DIR", "MCP_PUBLIC_URL",
  "TRANSCRIBER_API_URL", "DEPLOY_REPORT_API_URL", "TRANSCRIBER_MAX_DURATION_HOURS", "TRANSCRIBER_MAX_AUDIO_MB",
  "TRANSCRIBER_CACHE_DIR", "TRANSCRIBER_CACHE_DAYS", "TRANSCRIBER_POLL_SECONDS",
  // A publica do vault (ADR 0066) nao e segredo: a privada, sim, e fica em worker_prod e worker_dev.
  "VAULT_PUBLIC_KEY",
]);
