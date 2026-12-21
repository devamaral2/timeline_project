import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { accessNames, accessPrefix, isAccessName } from "./access.mjs";
import { ENVIRONMENTS, READABLE_NAMES } from "./environments.mjs";

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const ENV_EXAMPLE = resolve(ROOT, ".env.example");
/** Os Environments de desenvolvimento, um por servico, cada um com o proprio par de acesso (#457). */
const DEV_ENVIRONMENTS = Object.freeze(["auth_dev", "worker_dev"]);
/** O par sem prefixo e o Environment de antes: o unico de producao e do MCP, e o da transicao. */
const LEGACY = "antigo";
const INITIAL_VALUES = {
  API_PORT: "3001",
  API_SERVICE_URL: "http://127.0.0.1:3001",
  AUTH_SERVICE_URL: "http://127.0.0.1:3002",
  WEB_PORT: "3000",
  // ADR 0005: pasta de skills e agentes que o agente le e edita.
  AGENT_FILES_DIR: resolve(homedir(), ".braid", "agent-files"),
};
// Chaves do .env.example que o carregador padrao usa quando existem, mas que nao impedem `pnpm dev` de subir.
// O modo modelo (ADR 0019) liga cada provedor cuja chave existe; o token do MCP liga as ferramentas da agenda dele.
const MCP_SERVER_KEYS = [
  "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL", "BRAID_MCP_URL", "BRAID_MCP_TOKEN",
];
const DEFAULT_SCOPE_OPTIONAL_KEYS = new Set([
  "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "MCP_TOKEN", "MCP_OWNER_USER_ID",
  // Conexoes do Composio (`/api/ai/connections`): sem a chave, a pagina diz que o Composio nao esta configurado.
  "COMPOSIO_API_KEY",
  // Modelo do agente geral do worker (e do guia inicial das Conexoes): sem o par, o worker sobe e recusa as execucoes.
  "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL",
  // API e auth em SQLite (ADR 0024 e 0025): o Postgres antigo so serve a copia unica dos dados do auth e ao teardown
  // de worktree do modelo antigo.
  "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB", "POSTGRES_HOST_PORT",
  "DATABASE_URL", "AUTH_DATABASE_URL", "AUTH_TEST_DATABASE_URL",
  // O box do coder no computador do dono (ADR 0057, modo local): sem o endereco o `coder` usa o box do usuario na nuvem, se houver.
  "AGENT_LOCAL_BOX_URL",
  // O segredo mestre dos boxes (ADR 0057): o worker deriva dele o segredo do box de cada usuario. Sem ele o `coder` roda como
  // `researcher`. Nao e o AGENT_RUN_TOKEN_SECRET (o do MCP do app).
  "AGENT_BOX_MASTER_SECRET",
  // O segredo com que o worker assina o token de cada execucao (ADR 0053): o mesmo no MCP e no box. Sem ele o agente roda so
  // com as ferramentas sem dominio.
  "AGENT_RUN_TOKEN_SECRET",
  // O modelo barato da conferencia do que entra de fora (#447): sem a chave o app sobe, avisa e o conteudo de fora fica retido.
  "FREE_MODEL_API_KEY", "FREE_MODEL",
  // O vault (ADR 0066): sem o par o app sobe, e o vault responde que nao esta pronto. A privada e o limite de pedidos sao o
  // resto de worker_dev (#457): em desenvolvimento o worker sobe sem eles, com um aviso.
  "VAULT_PUBLIC_KEY", "VAULT_PRIVATE_KEY", "FREE_REQUEST_LIMIT",
  // Sem efeito desde #447: segue aqui so para nao recusar um valor ja guardado.
  "AGENT_INJECTION_GUARD",
  // O Bonsai local (ADR 0056): sem o endereco o roteador cai no agente geral.
  "BONSAI_URL", "BONSAI_TOKEN",
  // MCPs externos do agente geral (config/mcp.json): servidor sem a variavel fica de fora da execucao, nenhuma e obrigatoria.
  ...MCP_SERVER_KEYS,
]);
const SCOPES = Object.freeze({
  // A API e o worker sao dois containers do mesmo pod (ADR 0058), cada um com o proprio contrato: so o que o codigo dele le.
  // O que nao e segredo e o manifesto traz (os caminhos no volume, as URLs internas) fica fora daqui.
  "api-runtime": {
    // O banco e um arquivo SQLite no volume do pod (API_DATABASE_PATH, no manifesto), sem segredo (ADR 0024).
    // Enderecos nao sao daqui: vem do manifesto (environments.mjs).
    required: ["AUTH_INTERNAL_SERVICE_KEY"],
    optional: [
      // Modo modelo do chat (ADR 0019): as chaves dos provedores e o MCP da agenda, com o dono que ele representa.
      "OPENROUTER_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "MCP_TOKEN",
      "MCP_OWNER_USER_ID",
      "AGENT_CONFIG_OWNER_USER_ID",
      // Conexoes do Composio (`/api/ai/connections`).
      "COMPOSIO_API_KEY",
    ],
  },
  "worker-runtime": {
    required: [],
    optional: [
      // Os provedores de modelo do agente geral, as conexoes do Composio e o dono da configuracao do agente.
      "OPENROUTER_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "COMPOSIO_API_KEY",
      "AGENT_CONFIG_OWNER_USER_ID",
      // A roteadora do chat (o Bonsai, ADR 0056): o endereco do servidor de apps/bonsai e o token dele, se houver.
      "BONSAI_URL",
      "BONSAI_TOKEN",
      // O modelo barato da conferencia do que entra de fora (#447): a chave e o id do modelo. Sem a chave o conteudo de fora fica
      // retido.
      "FREE_MODEL_API_KEY",
      "FREE_MODEL",
      // A privada do vault (ADR 0066), que so o worker recebe: sem ela nenhuma chave salva e conferida nem aberta.
      "VAULT_PRIVATE_KEY",
      // Sem efeito desde #447: o manifesto ainda o traz, e o que ele traz vence; aqui so para nao recusar um valor.
      "AGENT_INJECTION_GUARD",
      // O provedor `claude_code` do turno de conversa (ADR 0037) usa o MCP da agenda do dono.
      "MCP_TOKEN",
      "MCP_OWNER_USER_ID",
      // O agente geral com papeis (ADR 0050): o segredo dos tokens por execucao e as chaves dos
      // MCPs externos de config/mcp.json. Servidor sem a variavel fica de fora da execucao; nenhuma e obrigatoria.
      "AGENT_RUN_TOKEN_SECRET",
      // Os boxes dos usuarios (ADR 0057): o segredo mestre, de que o worker deriva o segredo do box de cada um. O endereco do box
      // sai do id do usuario e do AGENT_BOX_NAMESPACE do manifesto. Sem o segredo o coder roda como researcher.
      "AGENT_BOX_MASTER_SECRET",
      // O endereco do MCP do app vem do manifesto, nao do 1Password.
      ...MCP_SERVER_KEYS.filter((key) => key !== "BRAID_MCP_URL"),
    ],
  },
  "auth-runtime": {
    // O banco e um arquivo SQLite no volume do pod (AUTH_DATABASE_PATH, no manifesto), sem segredo (ADR 0025). Enderecos,
    // NODE_ENV e limites de senha vem do manifesto; o emissor e o publico do token sao constantes do auth.
    required: ["AUTH_KEY_ENCRYPTION_KEY", "AUTH_INTERNAL_SERVICE_KEY"],
    optional: [
      // O pedido do box de cada usuario novo (ADR 0057): o auth entrega ao apps/box-controller com este token. Sem ele os pedidos
      // ficam guardados na tabela user_box_requests ate o controlador existir.
      "BOX_CONTROLLER_TOKEN",
    ],
  },
  // Servidor MCP da agenda, que o Claude Code usa para criar entidades (ADR 004). Age sempre como
  // MCP_OWNER_USER_ID. O endereco da API (API_SERVICE_URL) vem do manifesto.
  "mcp-runtime": {
    required: ["MCP_TOKEN", "AUTH_INTERNAL_SERVICE_KEY", "MCP_OWNER_USER_ID"],
    // AGENT_RUN_TOKEN_SECRET (ADR 0053): com ele o MCP tambem serve as execucoes do agente geral do worker; sem ele, so o dono.
    optional: ["AGENT_RUN_TOKEN_SECRET"],
  },
  // O controlador dos boxes (apps/box-controller, ADR 0057): cria o box de cada usuario que o auth pede. Precisa do segredo mestre
  // (para gravar no Secret de cada box o segredo derivado dele) e do token que o auth apresenta. O box em si nao carrega o 1Password:
  // o dono e o segredo dele vem do Secret que o controlador cria.
  "box-controller-runtime": {
    required: ["AGENT_BOX_MASTER_SECRET", "BOX_CONTROLLER_TOKEN"],
    optional: [],
  },
  // Servico local de transcricao (apps/transcriber, spec #39 e ADR 0029) e relator do pipeline local
  // (scripts/pipeline/report.mjs, ADR 0031), os dois no computador do dono. Cada um le so o proprio Environment, com o
  // proprio par de acesso (#459, `SERVICE_SCOPES`). A chave de dispositivo liga o destino de producao; o endereco e
  // versionado (scripts/production-gateway.json). HF_TOKEN e do pyannote (Hugging Face). O pipeline carrega o escopo
  // dele DENTRO do proprio processo (com prazo), nao por `secrets:exec`: uma queda do 1Password so desliga o relato.
  "transcriber-runtime": { required: [], optional: ENVIRONMENTS.transcriber_prod },
  "pipeline-runtime": { required: [], optional: ENVIRONMENTS.pipeline_prod },
});
/**
 * Os escopos com Environment proprio (#459). Com `soft`, uma falha do 1Password nao impede o processo de subir: o
 * transcritor atende as worktrees sem a chave de producao.
 */
const SERVICE_SCOPES = Object.freeze({
  "transcriber-runtime": Object.freeze({ environment: "transcriber_prod", soft: true }),
  "pipeline-runtime": Object.freeze({ environment: "pipeline_prod", soft: false }),
});
/**
 * A raiz da tela dos computadores (ADR 0065): so abre telas. Sai do segredo mestre dos boxes por HMAC, a mesma conta de
 * `deriveScreenRootSecret` (`@repo/runtime/screen-token`), aqui sem importar o pacote (o carregador roda antes do build).
 */
const SCREEN_ROOT = { from: "AGENT_BOX_MASTER_SECRET", to: "AGENT_SCREEN_ROOT_SECRET", label: "braid-screen-root:v1" };
/** Quem recebe a raiz da tela: a API (e o `pnpm dev`, sem scope). O container dela recebe so a raiz, nunca o mestre. */
const SCREEN_ROOT_SCOPES = new Set([undefined, "api-runtime"]);

export function deriveScreenRoot(master) {
  // O mesmo minimo do segredo mestre no worker e no controlador: um curto nao vira raiz.
  return typeof master === "string" && master.length >= 32 ? createHmac("sha256", master).update(SCREEN_ROOT.label).digest("hex") : undefined;
}

const LOCAL_OVERRIDE_KEYS = new Set([
  // Marca o .env.local de uma worktree: com ele, as URLs entre os servicos saem das portas dela.
  "WORKTREE_SLUG",
  "AGENT_CONFIG_OWNER_USER_ID",
  "WEB_PORT",
  "API_PORT",
  "API_HOST",
  "AUTH_PORT",
  "AUTH_HOST",
  // Por worktree: a porta interna do auth (faixa 3700-3799), e o endereco por onde o worker a chama.
  "AUTH_INTERNAL_PORT",
  "AUTH_INTERNAL_URL",
  // Por worktree: a porta do MCP e o id do admin da base dessa worktree.
  "MCP_PORT",
  "MCP_OWNER_USER_ID",
  // Por worktree: a porta do box do coder (faixa 3800-3899).
  "AGENT_BOX_PORT",
  // O endereco do box local da worktree: sem ele o `.env.local` deriva da AGENT_BOX_PORT (`applyLocalOverrides`).
  "AGENT_LOCAL_BOX_URL",
  // O dono do box local de `pnpm dev` (o id do usuario) e a pasta onde ele trabalha.
  "AGENT_BOX_LOCAL_OWNER_USER_ID",
  "AGENT_BOX_LOCAL_ROOT",
  // E o endereco do MCP da worktree (a porta MCP_PORT dela), de onde o worker traz as ferramentas do app.
  "BRAID_MCP_URL",
  "POSTGRES_HOST_PORT",
  "POSTGRES_DB",
  "AUTH_POSTGRES_DB",
  "BACKEND_URL",
  "AUTH_WEB_APP_URL",
  "AUTH_SERVICE_URL",
  "API_SERVICE_URL",
  "AUTH_INTERNAL_SERVICE_KEY",
  // Um par descartavel do vault no `.env.local` da worktree vale sobre o do Environment e o da configuracao.
  "VAULT_PUBLIC_KEY",
  "VAULT_PRIVATE_KEY",
  "COMPOSE_PROJECT_NAME",
]);

/** `missing`: so os NOMES das variaveis que faltam, que o exec deixa na mensagem de termino do container. */
function error(message, missing) {
  return Object.assign(new Error(`[1Password] ${message}`), missing ? { missing } : {});
}

function readEnvEntries(file) {
  if (!existsSync(file)) throw error(`arquivo de contrato não encontrado: ${file}`);

  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value]);
}

export function readEnvKeys(file = ENV_EXAMPLE) {
  return readEnvEntries(file).map(([key]) => key);
}

/**
 * Os valores locais das chaves obrigatorias que nao sao segredo (enderecos, portas, limites): os do .env.example, para que
 * so segredo precise estar no Environment. Um segredo fica vazio la e continua obrigatorio. Vale so sem scope: producao
 * nunca herda um endereco local por engano.
 */
export function localDefaults(scope, file = ENV_EXAMPLE) {
  if (scope) return {};
  const example = readEnvEntries(file).filter(([key, value]) => value && !DEFAULT_SCOPE_OPTIONAL_KEYS.has(key));
  return { ...Object.fromEntries(example), ...INITIAL_VALUES };
}

export function readLocalOverrides(file = resolve(ROOT, ".env.local")) {
  if (!existsSync(file)) return {};
  const overrides = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.trim().match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (match && LOCAL_OVERRIDE_KEYS.has(match[1])) overrides[match[1]] = match[2];
  }
  return overrides;
}

/** As chaves obrigatorias que nem o Environment, nem o .env.local, nem os padroes locais (ou o manifesto) resolvem. */
export function missingRequired(required, variables, localOverrides, defaults = {}) {
  return required.filter((key) => {
    const value = variables.get(key) || localOverrides[key] || defaults[key];
    return typeof value !== "string" || value.length === 0;
  });
}

export function applyLocalOverrides(environment, overrides) {
  const env = { ...environment, ...overrides };
  if (overrides.API_PORT) {
    env.API_SERVICE_URL = `http://127.0.0.1:${overrides.API_PORT}`;
  }
  // A porta interna do auth (ADR 0061) e a de cada worktree. Uma worktree ainda sem ela fica sem a porta: o padrao do
  // `.env.example` e o da principal, e o worker daqui falaria com o auth de la.
  if (overrides.AUTH_INTERNAL_PORT) {
    env.AUTH_INTERNAL_URL = overrides.AUTH_INTERNAL_URL ?? `http://127.0.0.1:${overrides.AUTH_INTERNAL_PORT}`;
  } else if (overrides.WORKTREE_SLUG) {
    delete env.AUTH_INTERNAL_PORT;
    delete env.AUTH_INTERNAL_URL;
  }
  // O box local de uma worktree escuta na porta dela: o worker o acha por ela, a menos que o `.env.local` diga outro endereco.
  if (overrides.AGENT_BOX_PORT && !overrides.AGENT_LOCAL_BOX_URL) {
    env.AGENT_LOCAL_BOX_URL = `http://127.0.0.1:${overrides.AGENT_BOX_PORT}`;
  }
  // O MCP do app de uma worktree tambem: o worker traz as ferramentas do app do MCP desta worktree, nao do da principal.
  if (overrides.MCP_PORT && !overrides.BRAID_MCP_URL) {
    env.BRAID_MCP_URL = `http://127.0.0.1:${overrides.MCP_PORT}/mcp`;
  }
  // POSTGRES_HOST_PORT tambem vale: e o que o .env.local da principal, sem WORKTREE_SLUG, usa.
  if (!overrides.WORKTREE_SLUG && !overrides.POSTGRES_HOST_PORT) return env;

  // So para `db:copy-from-postgres`: aponta a URL para o Postgres antigo local.
  if (overrides.POSTGRES_HOST_PORT && env.POSTGRES_USER && env.POSTGRES_PASSWORD && env.POSTGRES_DB) {
    const user = encodeURIComponent(env.POSTGRES_USER);
    const password = encodeURIComponent(env.POSTGRES_PASSWORD);
    const authDatabase = encodeURIComponent(overrides.AUTH_POSTGRES_DB ?? `${env.POSTGRES_DB}_auth`);
    env.AUTH_DATABASE_URL = `postgresql://${user}:${password}@127.0.0.1:${overrides.POSTGRES_HOST_PORT}/${authDatabase}`;
  }
  // O browser fala com o gateway do Auth. A API continua sendo um destino
  // interno, usado somente pelo Auth através de API_SERVICE_URL.
  env.BACKEND_URL = `http://127.0.0.1:${overrides.AUTH_PORT ?? env.AUTH_PORT}`;
  env.API_SERVICE_URL = `http://127.0.0.1:${overrides.API_PORT ?? env.API_PORT}`;
  env.AUTH_SERVICE_URL = `http://127.0.0.1:${overrides.AUTH_PORT ?? env.AUTH_PORT}`;
  // Worktrees expostas pelo Caddy (<slug>.braid.local) gravam a propria origem.
  env.AUTH_WEB_APP_URL = overrides.AUTH_WEB_APP_URL ?? `http://localhost:${overrides.WEB_PORT ?? env.WEB_PORT}`;
  return env;
}

async function createClient(token) {
  const module = await import("@1password/sdk");
  const sdk = module.default ?? module;
  return sdk.createClient({
    auth: token,
    integrationName: "Braid runtime environment loader",
    integrationVersion: "1.0.0",
  });
}

function readEnvironmentVariables(response, label, allowed) {
  const isSecret = (item) => typeof item?.name === "string" && typeof item?.value === "string";
  if (!Array.isArray(response) || !response.every(isSecret)) {
    throw error(`o Environment ${label} retornou uma resposta inválida`);
  }

  // So os nomes da lista daquele Environment: um endereco, um nome antigo ou uma chave de outro servico que sobrou la nao
  // chega a ninguem.
  return new Map(response.filter(({ name }) => allowed.has(name)).map(({ name, value }) => [name, value]));
}

/**
 * A única leitura de um Environment: uma consulta traz tudo; sem `reveal` (o `true`), os valores ocultos viriam vazios. O
 * erro leva o `label` (o nome do Environment), nunca o id nem o token, mesmo que o SDK os repita.
 */
async function readEnvironment(client, environmentId, { label = `'${environmentId}'`, allowed = READABLE_NAMES, token } = {}) {
  try {
    return readEnvironmentVariables(await client.environments.listSecrets(environmentId, true), label, allowed);
  } catch (cause) {
    if (cause instanceof Error && cause.message.startsWith("[1Password]")) throw cause;
    let reason = String(cause?.message ?? cause);
    for (const hidden of [token, environmentId]) if (hidden) reason = reason.replaceAll(hidden, "<oculto>");
    throw error(`não foi possível ler o Environment ${label}: ${reason}`);
  }
}

/** O par de um prefixo em `source`: `null` sem nenhum dos dois; com um so, o erro diz qual falta. */
function readAccess(source, prefix) {
  const names = accessNames(prefix);
  const token = source[names.token];
  const environmentId = source[names.environmentId];
  if (!token && !environmentId) return null;
  if (!token) throw error(`${names.token} não está definido`, [names.token]);
  if (!environmentId) throw error(`${names.environmentId} não está definido`, [names.environmentId]);
  return { token, environmentId };
}

async function readWith({ token, environmentId }, label, allowed, { client, createClient: connect = createClient }) {
  return readEnvironment(client ?? (await connect(token)), environmentId, { label, allowed, token });
}

/**
 * O Environment proprio de um servico (`auth_dev`, `transcriber_prod`, …), lido com o par do prefixo do nome e limitado a
 * lista dele em environments.mjs; `null` sem o par. `client` e `createClient` so sao passados pelos testes.
 */
export async function readServiceEnvironment(name, source = process.env, options = {}) {
  const access = readAccess(source, accessPrefix(name));
  return access ? readWith(access, name, new Set(ENVIRONMENTS[name]), options) : null;
}

const pairOf = (name) => Object.values(accessNames(name === LEGACY ? "" : accessPrefix(name))).join(", ");

/**
 * Desenvolvimento: cada Environment configurado manda na propria lista; o antigo fornece o resto, e a lista de um servico que
 * ainda nao tem par.
 */
async function readDevelopment(source, options) {
  const legacy = readAccess(source, "");
  const dedicated = DEV_ENVIRONMENTS.map((name) => ({ name, access: readAccess(source, accessPrefix(name)) }));
  if (!legacy && dedicated.every(({ access }) => !access)) {
    const wanted = DEV_ENVIRONMENTS.map((name) => `${pairOf(name)} (${name})`).join("; ");
    throw error(
      `nenhum par de acesso está definido. Defina ${wanted} e, enquanto durar a transição, ${pairOf(LEGACY)}`,
      [...DEV_ENVIRONMENTS, LEGACY].flatMap((name) => pairOf(name).split(", ")),
    );
  }

  const variables = legacy ? await readWith(legacy, LEGACY, READABLE_NAMES, options) : new Map();
  const report = [];
  const owned = new Set();
  for (const { name, access } of dedicated) {
    if (!access) {
      report.push({ name, configured: false, resolved: [], missing: [] });
      continue;
    }
    const values = await readWith(access, name, new Set(ENVIRONMENTS[name]), options);
    for (const key of ENVIRONMENTS[name]) {
      variables.delete(key);
      owned.add(key);
      if (values.get(key)) variables.set(key, values.get(key));
    }
    report.push({
      name,
      configured: true,
      resolved: ENVIRONMENTS[name].filter((key) => values.get(key)),
      missing: ENVIRONMENTS[name].filter((key) => !values.get(key)),
    });
  }
  return { variables, report, owned, legacy };
}

/**
 * Transcritor e pipeline (#459): o Environment do servico com o par dele e, so enquanto ele nao existir, o antigo com o par
 * antigo. Nos dois casos, so os nomes da lista do servico: o outro servico nao e lido nem precisa de acesso.
 */
async function readServiceScope(name, source, options) {
  const dedicated = readAccess(source, accessPrefix(name));
  const access = dedicated ?? readAccess(source, "");
  if (!access) {
    throw error(
      `nenhum par de acesso de ${name} está definido. Defina ${pairOf(name)} ou, enquanto durar a transição, ${pairOf(LEGACY)}`,
      pairOf(name).split(", "),
    );
  }
  const from = dedicated ? name : LEGACY;
  const variables = await readWith(access, from, new Set(ENVIRONMENTS[name]), options);
  const report = dedicated
    ? [{
        name,
        configured: true,
        resolved: ENVIRONMENTS[name].filter((key) => variables.get(key)),
        missing: ENVIRONMENTS[name].filter((key) => !variables.get(key)),
      }]
    : [];
  return { variables, report, owned: new Set(), legacy: dedicated ? null : access, service: name, from };
}

/** O que o servico nao vai ter, pelo nome e pelo Environment. */
function serviceWarnings(environment, { service, from }) {
  const warnings = [];
  if (from === LEGACY) {
    warnings.push(`aviso: o par de ${service} (${pairOf(service)}) não está definido; usando o Environment antigo`);
  }
  const absent = ENVIRONMENTS[service].filter((key) => !environment[key]);
  if (absent.length > 0) warnings.push(`aviso: falta ${absent.join(", ")} no Environment ${from}`);
  return warnings.map((warning) => `[1Password] ${warning}`);
}

/** Onde uma variavel que falta deveria estar, so com nomes. */
function whereMissing(key, { report, owned, legacy }) {
  const environment = DEV_ENVIRONMENTS.find((name) => ENVIRONMENTS[name].includes(key));
  if (environment && owned.has(key)) return `falta no Environment ${environment}`;
  const old = legacy ? `falta no Environment antigo` : `o par antigo (${pairOf(LEGACY)}) não está definido`;
  return environment && !report.find(({ name }) => name === environment).configured
    ? `${old}, e o par de ${environment} (${pairOf(environment)}) não está definido`
    : old;
}

/** Resolve o contrato solicitado a partir de um 1Password Environment. */
export async function resolveEnvironmentWithClient(client, environmentId, keys, fallbacks = {}) {
  const variables = await readEnvironment(client, environmentId);

  const failures = keys.flatMap((key) => {
    const value = variables.get(key) || fallbacks[key];
    return typeof value === "string" && value.length > 0 ? [] : [`${key}: variável ausente ou vazia`];
  });

  if (failures.length > 0) {
    throw error(
      `configuração incompleta no Environment '${environmentId}'; ${failures.length} variável(is) não pôde(ram) ser resolvida(s):\n- ${failures.join("\n- ")}`,
    );
  }

  return keys.map((key) => [key, variables.get(key) || fallbacks[key]]);
}

export function defaultScope() {
  const keys = [...new Set([...readEnvKeys(), ...DEV_ENVIRONMENTS.flatMap((name) => ENVIRONMENTS[name])])];
  return {
    required: keys.filter((key) => !DEFAULT_SCOPE_OPTIONAL_KEYS.has(key)),
    optional: keys.filter((key) => DEFAULT_SCOPE_OPTIONAL_KEYS.has(key)),
  };
}

export function scopeNames() {
  return Object.keys(SCOPES);
}

export function scopeKeys(scope) {
  const definition = SCOPES[scope];
  if (!definition) throw error(`scope desconhecido: '${scope}'`);
  return definition;
}

export async function resolveOnePasswordSecret(key, source = process.env, options = {}) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
    throw error(`nome de variável inválido: '${key}'`);
  }
  if (!defaultScope().required.concat(defaultScope().optional).includes(key)) {
    throw error(`'${key}' não está declarado em .env.example`);
  }

  const read = await readDevelopment(source, options);
  const value = read.variables.get(key) || INITIAL_VALUES[key];
  if (!value) throw error(`${key}: ${whereMissing(key, read)}`, [key]);
  return value;
}

/** Os avisos de desenvolvimento: o servico que ainda usa o Environment antigo e o que o worker nao vai ter. */
function developmentWarnings(environment, { report }) {
  const warnings = report
    .filter(({ configured }) => !configured)
    .map(({ name }) => `aviso: o par de ${name} (${pairOf(name)}) não está definido; usando o Environment antigo`);
  const absent = ENVIRONMENTS.worker_dev.filter((key) => !environment[key]);
  if (absent.length > 0) warnings.push(`aviso: o worker sobe sem ${absent.join(", ")} (faltam em worker_dev)`);
  return warnings.map((warning) => `[1Password] ${warning}`);
}

/**
 * Le o 1Password e monta o ambiente, sem recusar o que falta: `missing` traz os nomes obrigatorios que nada resolveu e
 * `report`, por Environment, os nomes resolvidos e os que faltam (`secrets:check`).
 *
 * Com scope (producao, e o MCP, o transcritor e o pipeline no computador), o que o processo ja recebeu vence: o manifesto
 * nunca e trocado pelo Environment nem por um valor local do carregador. O transcritor e o pipeline leem o proprio
 * Environment (`readServiceScope`); os outros escopos, o antigo. Sem scope (`pnpm dev`), valem os
 * Environments, o .env.local da worktree e os padroes do projeto. `client`, `createClient` e `localOverrides` so sao passados
 * pelos testes.
 */
export async function inspectOnePasswordEnvironment(source = process.env, { localOverrides = readLocalOverrides(), ...options } = {}) {
  const scope = source.ONEPASSWORD_SCOPE;
  const definition = scope ? scopeKeys(scope) : defaultScope();
  const keys = [...new Set([...definition.required, ...definition.optional])];

  let read;
  if (scope && SERVICE_SCOPES[scope]) {
    read = await readServiceScope(SERVICE_SCOPES[scope].environment, source, options);
  } else if (scope) {
    const access = readAccess(source, "");
    if (!access) {
      const { token } = accessNames();
      throw error(`${token} não está definido`, [token]);
    }
    read = { variables: await readWith(access, LEGACY, READABLE_NAMES, options), report: [], owned: new Set(), legacy: access };
  } else {
    read = await readDevelopment(source, options);
  }
  const { variables, legacy } = read;

  const defaults = localDefaults(scope);
  const given = scope ? Object.fromEntries(Object.entries(source).filter(([, value]) => value)) : {};
  const missing = missingRequired(definition.required, variables, localOverrides, { ...defaults, ...given });
  const resolved = Object.fromEntries(
    keys.flatMap((key) => {
      const value = variables.get(key) || localOverrides[key] || defaults[key];
      return typeof value === "string" && value.length > 0 ? [[key, value]] : [];
    }),
  );
  const projectValues = scope
    ? {}
    : {
        ...INITIAL_VALUES,
        API_SERVICE_URL: `http://127.0.0.1:${localOverrides.API_PORT ?? source.API_PORT ?? INITIAL_VALUES.API_PORT}`,
      };

  const environment = { ...source, ...projectValues, ...localOverrides, ...resolved, ...given };
  delete environment.ONEPASSWORD_SCOPE;
  if (SCREEN_ROOT_SCOPES.has(scope)) {
    // Sem scope (`pnpm dev`) vale o mestre que o worker e o box daqui recebem, mesmo que venha do ambiente e nao do 1Password.
    const root = deriveScreenRoot(scope ? variables.get(SCREEN_ROOT.from) : environment[SCREEN_ROOT.from]);
    if (root) environment[SCREEN_ROOT.to] = root;
  }

  const report = [...read.report];
  if (legacy) {
    const expected = keys.filter((key) => READABLE_NAMES.has(key) && !read.owned.has(key));
    report.push({
      name: LEGACY,
      configured: true,
      resolved: expected.filter((key) => variables.get(key)),
      missing: expected.filter((key) => !variables.get(key)),
    });
  }

  return {
    env: applyLocalOverrides(environment, localOverrides),
    keys,
    report,
    missing,
    warnings: read.service ? serviceWarnings(environment, read) : scope ? [] : developmentWarnings(environment, read),
    read,
  };
}

/** Recusa uma leitura com obrigatoria faltando, dizendo cada nome e, sem scope, em qual Environment. */
export function requireComplete({ missing, read }, scope) {
  if (missing.length === 0) return;
  const lines = missing.map((key) => (scope ? key : `${key}: ${whereMissing(key, read)}`));
  throw error(
    `configuração incompleta para o scope '${scope ?? "default"}'; variável(is) ausente(s):\n- ${lines.join("\n- ")}`,
    missing,
  );
}

async function loadComplete(source, options) {
  const inspected = await inspectOnePasswordEnvironment(source, options);
  requireComplete(inspected, source.ONEPASSWORD_SCOPE);
  const { env, keys, warnings, read } = inspected;
  return { env, keys, warnings, ...(read.from ? { environment: read.from } : {}) };
}

async function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(error(`o 1Password não respondeu em ${Math.round(ms / 1000)} s`)), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** A mensagem de uma falha sem token nem id, mesmo que o SDK os repita ao criar o cliente. */
function withoutAccessValues(message, source) {
  let text = message.replace(/^\[1Password\] /, "");
  for (const [name, value] of Object.entries(source)) if (value && isAccessName(name)) text = text.replaceAll(value, "<oculto>");
  return text;
}

/**
 * O transcritor sobe mesmo sem o 1Password (#459): tenta algumas vezes (no login a rede pode nao ter subido) e, sem
 * resposta, segue com o que o processo ja tem, avisando. Um par que falta nao muda com o tempo e nao e repetido.
 */
async function loadOrGoWithout(source, name, { deadlineMs = 20_000, retryDelaysMs = [5_000, 15_000], sleep = delay, ...options }) {
  let failure;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    if (attempt > 0) await sleep(retryDelaysMs[attempt - 1]);
    try {
      return await withDeadline(loadComplete(source, options), deadlineMs);
    } catch (cause) {
      failure = cause;
      if (cause?.missing) break;
    }
  }
  const env = { ...source };
  delete env.ONEPASSWORD_SCOPE;
  const reason = withoutAccessValues(String(failure?.message ?? failure), source);
  return {
    env,
    keys: ENVIRONMENTS[name],
    warnings: [
      `[1Password] aviso: ${reason}; sem ${name}, o serviço sobe sem a chave de produção. Depois de corrigir, reinicie-o.`,
    ],
  };
}

/** `client`, `createClient`, `localOverrides`, `sleep`, `deadlineMs` e `retryDelaysMs` so sao passados pelos testes. */
export async function loadOnePasswordEnvironment(source = process.env, options = {}) {
  const service = SERVICE_SCOPES[source.ONEPASSWORD_SCOPE];
  return service?.soft ? loadOrGoWithout(source, service.environment, options) : loadComplete(source, options);
}

export function rootPath() {
  return ROOT;
}
