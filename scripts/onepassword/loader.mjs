import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { accessNames, accessPrefix, isAccessName } from "./access.mjs";
import { ENVIRONMENTS, READABLE_NAMES } from "./environments.mjs";
import { vaultPublicKeyOf } from "./vault-public-key.mjs";

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const ENV_EXAMPLE = resolve(ROOT, ".env.example");
/** Os Environments de desenvolvimento, um por servico, cada um com o proprio par de acesso (#457). */
const DEV_ENVIRONMENTS = Object.freeze(["auth_dev", "api_dev", "worker_dev"]);
const INITIAL_VALUES = {
  API_PORT: "3001",
  API_SERVICE_URL: "http://127.0.0.1:3001",
  AUTH_SERVICE_URL: "http://127.0.0.1:3002",
  WEB_PORT: "3000",
  // ADR 0005: pasta de skills e agentes que o agente le e edita.
  AGENT_FILES_DIR: resolve(homedir(), ".braid", "agent-files"),
};
// Chaves do .env.example que o carregador padrao usa quando existem, mas que nao impedem `pnpm dev` de subir. Nenhuma chave de
// provedor de modelo nem de MCP externo vem daqui (#487): cada pessoa salva as suas no Vault.
const DEFAULT_SCOPE_OPTIONAL_KEYS = new Set([
  // A chave de acesso do dono da maquina (ADR 0037): segredo local, so do .env.local; nunca vem do 1Password.
  "BRAID_OWNER_ACCESS_KEY",
  // O box do coder no computador do dono (ADR 0057, modo local): sem o endereco o `coder` usa o box do usuario na nuvem, se houver.
  "AGENT_LOCAL_BOX_URL",
  // O modelo barato da conferencia do que entra de fora (#447): sem a chave o app sobe, avisa e o conteudo de fora fica retido.
  // O de visao confere as imagens e as capturas de tela (ADR 0062): sem ele vale o padrao do codigo.
  "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_VISION_MODEL",
  // O vault (ADR 0066): sem o par o app sobe, e o vault responde que nao esta pronto. A publica e de api_dev, a privada e o limite
  // de pedidos de worker_dev (#457); sem elas o app sobe, com um aviso.
  "VAULT_PUBLIC_KEY", "VAULT_PRIVATE_KEY", "FREE_REQUEST_LIMIT",
]);
/**
 * Os escopos de servicos que rodam no computador do dono, cada um com o proprio Environment e o proprio par de acesso (#459):
 * o transcritor e o relator do pipeline. A chave de dispositivo liga o destino de producao; o endereco e versionado
 * (scripts/production-gateway.json). HF_TOKEN e do pyannote (Hugging Face). O pipeline carrega o escopo dele DENTRO do proprio
 * processo (com prazo), nao por `secrets:exec`: uma queda do 1Password so desliga o relato. Os servicos do cluster nao passam
 * por aqui (#461): la o Secret de cada um e o que o `pnpm secrets:push` envia.
 * Com `soft`, uma falha do 1Password nao impede o processo de subir: o transcritor atende as worktrees sem a chave de producao.
 */
const SERVICE_SCOPES = Object.freeze({
  "transcriber-runtime": Object.freeze({ environment: "transcriber_prod", soft: true }),
  "pipeline-runtime": Object.freeze({ environment: "pipeline_prod", soft: false }),
});
const SCOPES = Object.freeze(
  Object.fromEntries(
    Object.entries(SERVICE_SCOPES).map(([scope, { environment }]) => [scope, { required: [], optional: ENVIRONMENTS[environment] }]),
  ),
);
const LOCAL_OVERRIDE_KEYS = new Set([
  // Marca o .env.local de uma worktree: com ele, as URLs entre os servicos saem das portas dela.
  "WORKTREE_SLUG",
  "WEB_PORT",
  "API_PORT",
  "API_HOST",
  "AUTH_PORT",
  "AUTH_HOST",
  // Por worktree: a porta interna do auth (faixa 3700-3799), e o endereco por onde o worker a chama.
  "AUTH_INTERNAL_PORT",
  "AUTH_INTERNAL_URL",
  // Por worktree: a porta do MCP.
  "MCP_PORT",
  // A chave de acesso do dono da maquina (a do admin da base dessa worktree, ou a do dono no computador dele): so do .env.local.
  "BRAID_OWNER_ACCESS_KEY",
  // Por worktree: a porta do box do coder (faixa 3800-3899).
  "AGENT_BOX_PORT",
  // O endereco do box local da worktree: sem ele o `.env.local` deriva da AGENT_BOX_PORT (`applyLocalOverrides`).
  "AGENT_LOCAL_BOX_URL",
  // A pasta em que o box local de `pnpm dev` trabalha (o dono dele e o da chave de acesso acima).
  "AGENT_BOX_LOCAL_ROOT",
  "BACKEND_URL",
  "AUTH_WEB_APP_URL",
  "AUTH_SERVICE_URL",
  "API_SERVICE_URL",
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
  if (!overrides.WORKTREE_SLUG) return env;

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
async function readEnvironment(client, environmentId, { label, allowed, token }) {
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

/** Os dois nomes do par de acesso de um Environment (`auth_dev` → `AUTH_OP_…`). */
const pairOf = (name) => Object.values(accessNames(accessPrefix(name))).join(", ");

/**
 * O par sem prefixo abria o Environment antigo, que saiu (#461): nada mais o le. Um ambiente que
 * ainda o tem recebe o aviso junto da mensagem que aponta os pares novos: ele nao vale mais e pode ser tirado.
 */
function legacyNote(source) {
  const { token, environmentId } = accessNames();
  return source[token] || source[environmentId]
    ? `. O par antigo (${token}, ${environmentId}) não vale mais: tire-o do ambiente`
    : "";
}

/**
 * Desenvolvimento: `auth_dev`, `api_dev` e `worker_dev`, cada um com o proprio par. O do auth e obrigatorio (a chave de cifra e a
 * senha do admin saem dele); sem o da API ou o do worker o app sobe e o aviso diz o que fica sem (o vault e o uso gratis).
 */
async function readDevelopment(source, options) {
  const dedicated = DEV_ENVIRONMENTS.map((name) => ({ name, access: readAccess(source, accessPrefix(name)) }));
  if (!dedicated[0].access) {
    const wanted = DEV_ENVIRONMENTS.map((name) => `${pairOf(name)} (${name})`).join("; ");
    throw error(
      `o par de acesso de auth_dev não está definido. Defina ${wanted}${legacyNote(source)}`,
      DEV_ENVIRONMENTS.flatMap((name) => pairOf(name).split(", ")),
    );
  }

  const variables = new Map();
  const report = [];
  for (const { name, access } of dedicated) {
    if (!access) {
      report.push({ name, configured: false, resolved: [], missing: [] });
      continue;
    }
    const values = await readWith(access, name, new Set(ENVIRONMENTS[name]), options);
    for (const key of ENVIRONMENTS[name]) if (values.get(key)) variables.set(key, values.get(key));
    report.push({
      name,
      configured: true,
      resolved: ENVIRONMENTS[name].filter((key) => values.get(key)),
      missing: ENVIRONMENTS[name].filter((key) => !values.get(key)),
    });
  }
  return { variables, report };
}

/**
 * Transcritor e pipeline (#459): o Environment do servico, com o par dele e so os nomes da lista dele: o outro servico nao e lido
 * nem precisa de acesso.
 */
async function readServiceScope(name, source, options) {
  const access = readAccess(source, accessPrefix(name));
  if (!access) {
    throw error(`o par de acesso de ${name} não está definido. Defina ${pairOf(name)}${legacyNote(source)}`, pairOf(name).split(", "));
  }
  const variables = await readWith(access, name, new Set(ENVIRONMENTS[name]), options);
  const report = [
    {
      name,
      configured: true,
      resolved: ENVIRONMENTS[name].filter((key) => variables.get(key)),
      missing: ENVIRONMENTS[name].filter((key) => !variables.get(key)),
    },
  ];
  return { variables, report, service: name };
}

/** O que o servico nao vai ter, pelo nome e pelo Environment. */
function serviceWarnings(environment, { service }) {
  const absent = ENVIRONMENTS[service].filter((key) => !environment[key]);
  return absent.length > 0 ? [`[1Password] aviso: falta ${absent.join(", ")} no Environment ${service}`] : [];
}

/** Onde uma variavel que falta deveria estar, so com nomes. */
function whereMissing(key, { report }) {
  const environment = DEV_ENVIRONMENTS.find((name) => ENVIRONMENTS[name].includes(key));
  if (!environment) return "falta no .env.local";
  return report.find(({ name }) => name === environment)?.configured
    ? `falta no Environment ${environment}`
    : `o par de ${environment} (${pairOf(environment)}) não está definido`;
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
  if (!READABLE_NAMES.has(key)) {
    throw error(`'${key}' não está em nenhum Environment da lista (scripts/onepassword/environments.mjs)`);
  }

  const read = await readDevelopment(source, options);
  const value = read.variables.get(key) || INITIAL_VALUES[key];
  if (!value) throw error(`${key}: ${whereMissing(key, read)}`, [key]);
  return value;
}

/**
 * Em desenvolvimento, a publica do vault que falta sai da privada do worker: sem o par de `api_dev` as pessoas ficariam sem como
 * salvar chave. Uma publica definida nunca e trocada (pode haver uma troca de par em curso). So a publica chega a API.
 */
function fillVaultPublicKey(environment) {
  if (environment.VAULT_PUBLIC_KEY || !environment.VAULT_PRIVATE_KEY) return;
  const publicKey = vaultPublicKeyOf(environment.VAULT_PRIVATE_KEY.split(",")[0]);
  if (publicKey) environment.VAULT_PUBLIC_KEY = publicKey;
}

/** Os avisos de desenvolvimento: o que a API e o worker nao vao ter. */
function developmentWarnings(environment, { report }) {
  const warnings = [];
  for (const [name, who] of [["api_dev", "a API"], ["worker_dev", "o worker"]]) {
    if (!report.find((entry) => entry.name === name).configured) warnings.push(`aviso: o par de ${name} (${pairOf(name)}) não está definido`);
    const absent = ENVIRONMENTS[name].filter((key) => !environment[key]);
    if (absent.length > 0) warnings.push(`aviso: ${who} sobe sem ${absent.join(", ")} (faltam em ${name})`);
  }
  return warnings.map((warning) => `[1Password] ${warning}`);
}

/**
 * Le o 1Password e monta o ambiente, sem recusar o que falta: `missing` traz os nomes obrigatorios que nada resolveu e
 * `report`, por Environment, os nomes resolvidos e os que faltam (`secrets:check`).
 *
 * Com scope (o transcritor e o pipeline, no computador do dono), o que o processo ja recebeu vence, e so o Environment do
 * servico e lido (`readServiceScope`). Sem scope (`pnpm dev`), valem `auth_dev`, `api_dev` e `worker_dev`, o .env.local da worktree e os
 * padroes do projeto. `client`, `createClient` e `localOverrides` so sao passados pelos testes.
 */
export async function inspectOnePasswordEnvironment(source = process.env, { localOverrides = readLocalOverrides(), ...options } = {}) {
  const scope = source.ONEPASSWORD_SCOPE;
  const definition = scope ? scopeKeys(scope) : defaultScope();
  const keys = [...new Set([...definition.required, ...definition.optional])];

  const read = scope ? await readServiceScope(SERVICE_SCOPES[scope].environment, source, options) : await readDevelopment(source, options);
  const { variables } = read;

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
  if (!scope) fillVaultPublicKey(environment);

  return {
    env: applyLocalOverrides(environment, localOverrides),
    keys,
    report: read.report,
    missing,
    warnings: read.service ? serviceWarnings(environment, read) : developmentWarnings(environment, read),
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
  return { env, keys, warnings, ...(read.service ? { environment: read.service } : {}) };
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
