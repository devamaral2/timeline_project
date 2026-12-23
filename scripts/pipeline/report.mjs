// O relator do deploy: manda ao Braid o andamento da execucao do pipeline (ADR 0031), para a tarefa de deploy subir
// e se atualizar sozinha, etapa por etapa, ate `completed` ou `failed`.
//
// Sem dependencias: so builtins do node e o `fetch` nativo, porque o pipeline roda de um clone que pode nao ter
// `node_modules` ainda. Nunca derruba, atrasa nem muda o resultado ou o codigo de saida do pipeline: toda falha vira
// aviso no log, cada pedido tem prazo, e o fim do processo espera o esvaziamento por um tempo limitado.
//
// Ligacao: `createRunState({ onChange: reporter.observe })` (run-state.mjs) chama `observe` a cada gravacao do estado.
// O relator guarda so o ultimo estado (fila de 1): um pedido por vez, sempre com o instantaneo mais novo.
//
// O log das etapas tem fila propria e ordenada, separada da do ultimo estado (fundir estados e certo, fundir pedacos
// de log nao): por etapa, o relator le o arquivo de log a partir do deslocamento que a API confirmou, em BYTES DO
// ARQUIVO, e manda o texto ja redigido. O arquivo no disco e a fonte: uma queda de rede so atrasa. O instantaneo final
// espera o log inteiro subir, porque a API so o aceita com o log que ele declara em `logBytes`.

import { readFileSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessNames, isAccessName, withoutAccess } from "../onepassword/access.mjs";

const REPORT_PATH = "api/deploy-report/runs";
const KEY_PREFIX = "bdk_";
const SCOPE = "pipeline-runtime";
// O Environment do relator e o prefixo do par de acesso dele (#459). O par sem prefixo (o Environment antigo) nao vale mais (#461).
const ENVIRONMENT = "pipeline_prod";
const PAIR = accessNames("PIPELINE");
const URL_VAR = "DEPLOY_REPORT_API_URL";
const KEY_VAR = "DEPLOY_REPORT_DEVICE_KEY";
const MIN_SECRET_LENGTH = 6;
// O texto de um pedaco de log vai ate 64 KiB (o teto da API); o corpo em JSON, com bytes ESC virando 6, cabe nos
// 512 KiB do gateway. A janela lida do arquivo e menor, e e encolhida ate o texto redigido caber.
const LOG_CHUNK_MAX_BYTES = 64 * 1024;
const LOG_WINDOW_BYTES = 48 * 1024;
// Quanto alem da janela o relator le so para ver se uma credencial atravessa o corte (um segredo nao e partido entre
// dois pedacos). Uma credencial maior que isso, de uma linha sem espaco, ainda pode vazar a cauda: limite documentado.
const LOG_LOOKAHEAD_BYTES = 4096;
// Tentativas de ler um log que falha (erro de E/S): com o recuo de 1, 2, 4 e 8 s, cerca de 15 s.
const READ_FAILURE_ATTEMPTS = 4;
const LOG_SEGMENT = "steps";
// O texto livre do estado (mensagem do commit, conclusao, nota de etapa) e cortado aqui: a API recusa o relato inteiro
// acima de 20 mil caracteres num campo e o gateway acima de 64 KiB no corpo, e o tamanho de um erro nao pode custar o relato.
const REPORT_TEXT_MAX_CHARS = 2_000;

// `toWellFormed`: o corte pode partir um caractere de dois pontos de codigo, e a metade que sobra nao segue.
const cutText = (text) => (text.length > REPORT_TEXT_MAX_CHARS ? `${text.slice(0, REPORT_TEXT_MAX_CHARS - 1).toWellFormed()}…` : text);

export const defaultWarn = (message) => console.warn(`[relato de deploy] ${message}`);

const safeWarn = (warn, message) => {
  try {
    warn(message);
  } catch {}
};

/** So uma execucao que implanta e relatada: `--dry-run`, `--gate-only` e `--no-deploy` nao tem deploy a acompanhar. */
export function reportsRun(options) {
  return !options.dryRun && !options.gateOnly && !options.noDeploy;
}

/**
 * O ambiente das etapas do pipeline (testes, deploy, APK) sem o 1Password (nenhum par de acesso, de servico nenhum) e sem
 * as variaveis do relator e do transcritor: o `op.env` do servico e a sessao grafica poem o que tiverem no ambiente deste
 * processo, e nenhuma etapa precisa disso.
 */
export function withoutReportSecrets(env) {
  return Object.fromEntries(
    Object.entries(withoutAccess(env)).filter(([name]) => !/^(OP_|DEPLOY_REPORT_|TRANSCRIBER_)/.test(name) && name !== "HF_TOKEN"),
  );
}

/** Os tokens de acesso ao 1Password presentes em `env`, para o relator os esconder de avisos e logs. */
export function accessTokens(env) {
  return Object.entries(env).filter(([name, value]) => value && isAccessName(name) && name.endsWith("TOKEN")).map(([, value]) => value);
}

export const triggerOf = (options) => (options.ifChanged ? "timer" : "manual");

/** `localhost` (e `*.localhost`), 127.0.0.0/8 e `::1`: o unico lugar onde a chave pode ir sem TLS. */
function isLoopback(hostname) {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "[::1]") return true;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return octets !== null && Number(octets[1]) === 127 && octets.slice(1).every((octet) => Number(octet) <= 255);
}

/** O endereco publico do gateway, versionado (scripts/production-gateway.json), o mesmo do transcritor. */
export function productionGatewayUrl() {
  return JSON.parse(readFileSync(new URL("../production-gateway.json", import.meta.url), "utf8")).url;
}

/** Numa worktree ligada o `.git` e um arquivo; na principal e no clone do pipeline, uma pasta. */
export function isLinkedWorktree(root = fileURLToPath(new URL("../..", import.meta.url))) {
  try {
    return statSync(join(root, ".git")).isFile();
  } catch {
    return false;
  }
}

/**
 * O destino do relato num ambiente. A chave liga; o endereco e o do ambiente (um gateway local, num teste) ou, sem ele,
 * `defaultUrl`. Numa worktree ligada so vale loopback.
 * @param {Record<string, string | undefined>} env
 * @param {{ defaultUrl?: string, linkedWorktree?: boolean }} [options]
 * @returns {{ state: "ready", url: string, key: string } | { state: "absent" } | { state: "partial", missing: string[] } | { state: "invalid", reason: string }}
 */
export function readReportTarget(env, { defaultUrl = "", linkedWorktree = false } = {}) {
  const given = (env[URL_VAR] ?? "").trim();
  const key = (env[KEY_VAR] ?? "").trim();
  if (!key) return given ? { state: "partial", missing: [KEY_VAR] } : { state: "absent" };
  const url = given || defaultUrl;
  if (!url) return { state: "partial", missing: [URL_VAR] };
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { state: "invalid", reason: `${URL_VAR} nao e um endereco valido` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { state: "invalid", reason: `${URL_VAR} precisa ser https (http so em loopback)` };
  }
  // A chave de dispositivo vai no primeiro pedido: sem TLS qualquer ponto do caminho a le e a reusa.
  if (parsed.protocol === "http:" && !isLoopback(parsed.hostname)) {
    return { state: "invalid", reason: `${URL_VAR} precisa ser https: http so vale em loopback (localhost, 127.0.0.1, [::1])` };
  }
  if (linkedWorktree && !isLoopback(parsed.hostname)) {
    return { state: "invalid", reason: `uma worktree nao envia nada a producao: ${URL_VAR} precisa ser um endereco local` };
  }
  if (!key.startsWith(KEY_PREFIX)) return { state: "invalid", reason: `${KEY_VAR} precisa comecar com ${KEY_PREFIX}` };
  return { state: "ready", url: url.replace(/\/+$/, ""), key };
}

async function loadFromOnePassword(source) {
  const { loadOnePasswordEnvironment } = await import("../onepassword/loader.mjs");
  return loadOnePasswordEnvironment(source);
}

/**
 * Resolve o destino do relato. Uma chave ja no ambiente (worktree, teste) vale com o endereco que vier junto, e nunca com o
 * de producao. Sem ela, a chave vem de `pipeline_prod` (par `PIPELINE_OP_…`), pelo carregador,
 * DENTRO deste processo e com prazo duro, e vai ao endereco versionado. Uma queda do 1Password so desliga o relato: nunca
 * bloqueia o deploy, e as variaveis carregadas nao entram no ambiente dos testes. Uma worktree ligada nao le a chave de
 * producao. Devolve `null` (com um aviso) quando nao ha destino.
 *
 * @param {{ env?: Record<string, string | undefined>, warn?: (message: string) => void, loadEnvironment?: (source: object) => Promise<{ env: Record<string, string | undefined>, environment?: string }>, deadlineMs?: number, onLingering?: () => void, linkedWorktree?: boolean }} input
 *   `onLingering` e chamado quando o prazo estoura com o carregador ainda pendurado: quem chamou pode precisar forcar a saida.
 */
export async function resolveReportTarget({
  env = process.env,
  warn = defaultWarn,
  loadEnvironment = loadFromOnePassword,
  deadlineMs = 15_000,
  onLingering,
  linkedWorktree = isLinkedWorktree(),
} = {}) {
  const off = (reason) => {
    safeWarn(warn, `${reason}; o deploy segue sem relato.`);
    return null;
  };

  if ((env[KEY_VAR] ?? "").trim()) {
    const direct = readReportTarget(env, { linkedWorktree });
    if (direct.state === "ready") return { url: direct.url, key: direct.key, secrets: [] };
    return off(direct.state === "partial" ? `configuracao incompleta: falta ${direct.missing[0]}` : direct.reason);
  }
  if (linkedWorktree) return off(`sem ${KEY_VAR} no ambiente, e uma worktree nao le a chave de producao`);
  if (!Object.values(PAIR).some((name) => env[name])) {
    return off(`sem ${KEY_VAR} e sem o par de acesso de ${ENVIRONMENT} (${Object.values(PAIR).join(", ")})`);
  }

  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, deadlineMs, DEADLINE);
  });
  const secrets = accessTokens(env);
  // Copia agora: quem chamou pode mexer no ambiente enquanto o 1Password responde.
  const source = { ...env, ONEPASSWORD_SCOPE: SCOPE };
  try {
    const loaded = await Promise.race([Promise.resolve().then(() => loadEnvironment(source)), deadline]);
    if (loaded === DEADLINE) {
      try {
        onLingering?.();
      } catch {}
      return off(`o 1Password nao respondeu no prazo (${Math.round(deadlineMs / 1000)}s)`);
    }
    const read = readReportTarget(loaded?.env ?? {}, { defaultUrl: productionGatewayUrl() });
    if (read.state === "invalid") return off(read.reason);
    if (read.state !== "ready") {
      return off(`falta ${KEY_VAR} no Environment ${ENVIRONMENT}`);
    }
    return { url: read.url, key: read.key, secrets: loadedSecrets(loaded) };
  } catch (error) {
    // O carregador usa o SDK do 1Password, que so existe depois do `pnpm install` do clone: na primeira execucao de um
    // clone novo o `install` roda DEPOIS desta resolucao, e o relato so volta na execucao seguinte.
    if (error?.code === "ERR_MODULE_NOT_FOUND") {
      safeWarn(warn, "o carregador do 1Password precisa das dependencias do clone (pnpm install), que esta execucao ainda esta instalando; o deploy segue sem relato e ele volta na proxima execucao.");
      return null;
    }
    return off(redact(String(error?.message ?? error), secrets));
  } finally {
    clearTimeout(timer);
  }
}

const DEADLINE = Symbol("deadline");

/**
 * Os valores de segredo que o 1Password entregou (as variaveis do escopo cujo nome diz chave, token, senha ou
 * segredo): o relator os troca por `***` no log, alem da chave do destino e do token do 1Password.
 */
function loadedSecrets(loaded) {
  if (!loaded?.env) return [];
  const names = loaded.keys ?? Object.keys(loaded.env);
  return names
    .filter((name) => /KEY|TOKEN|SECRET|PASSWORD|SENHA/i.test(name))
    .map((name) => loaded.env[name])
    .filter((value) => typeof value === "string" && value.length >= MIN_SECRET_LENGTH);
}

/** Troca chaves de dispositivo, `Bearer <token>` e os valores de segredo conhecidos por `***`. */
export function redact(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH) out = out.split(secret).join("***");
  }
  return out
    .replace(new RegExp(`${KEY_PREFIX}[A-Za-z0-9_-]+`, "g"), "***")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "***");
}

/**
 * Onde, em `bytes`, ha algo que `redact` trocaria: valores de segredo, chaves de dispositivo e `Bearer <token>`. Olha os
 * BYTES (latin1, um caractere por byte), entao os indices sao deslocamentos do arquivo. Devolve intervalos [inicio, fim)
 * unidos e ordenados.
 */
export function redactionSpans(bytes, secrets = []) {
  const text = bytes.toString("latin1");
  const found = [];
  for (const secret of secrets) {
    if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) continue;
    const needle = Buffer.from(secret, "utf8").toString("latin1");
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) found.push([at, at + needle.length]);
  }
  for (const pattern of [new RegExp(`${KEY_PREFIX}[A-Za-z0-9_-]+`, "g"), /Bearer[ \t\r\n\f\v]+[A-Za-z0-9._~+/=-]{8,}/g]) {
    for (const match of text.matchAll(pattern)) found.push([match.index, match.index + match[0].length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of found) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/**
 * Move o corte `cut` (deslocamento em `data`) para que nenhuma credencial fique dividida entre dois pedacos: se ele cai
 * dentro de um trecho que a redacao troca, recua para o comeco do trecho; se o trecho comeca em zero, avanca para o fim.
 * `eof` diz que `data` vai ate o fim do arquivo (sem isso, um trecho que encosta no fim dos dados pode continuar).
 */
export function safeCut(data, cut, eof, secrets = []) {
  for (const [start, end] of redactionSpans(data, secrets)) {
    if (start < cut && (cut < end || (cut === end && end === data.length && !eof))) return start > 0 ? start : end;
  }
  return cut;
}

const STATUS = { running: "running", passed: "completed", failed: "failed", interrupted: "interrupted" };

/**
 * O instantaneo do estado da execucao, no formato do contrato estrito `DeployRunSnapshot` (@repo/contracts): o `sha`
 * vira `commit`, `passed` vira `completed` (`interrupted` segue igual), `soft` vira `light`, a identidade da etapa e o nome. Copia tudo: o estado
 * continua mudando depois. `logBytes(nome)` e o tamanho do arquivo de log da etapa (zero por padrao).
 */
/**
 * Onde cortar uma linha maior que a janela (sem quebra de linha nos `length` bytes lidos). Corta depois do ultimo
 * espaco ou tab: um segredo nao tem espaco em branco, entao nao e partido entre dois pedacos (a redacao age por
 * pedaco), e um byte ASCII e sempre limite de caractere. Sem espaco na janela, recua do fim ate um limite de
 * caractere UTF-8, sem partir uma sequencia multibyte.
 */
export function forcedCut(buffer, length) {
  for (let index = length - 1; index >= 0; index--) {
    if (buffer[index] === 0x20 || buffer[index] === 0x09) return index + 1;
  }
  let lead = length - 1;
  while (lead > 0 && length - lead < 4 && (buffer[lead] & 0xc0) === 0x80) lead--;
  const first = buffer[lead];
  const sequence = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1;
  if (lead + sequence > length && lead > 0) return lead;
  return length;
}

export function snapshotOf(state, { trigger, logBytes = () => 0 }) {
  return {
    commit: state.sha,
    message: state.message,
    trigger,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    status: STATUS[state.status] ?? state.status,
    conclusion: state.conclusion,
    sessions: state.groups.map((group) => ({
      id: group.id,
      title: group.title,
      steps: group.steps.map((step) => ({
        id: step.name,
        name: step.name,
        state: step.status,
        light: Boolean(step.soft),
        startedAt: step.startedAt,
        finishedAt: step.finishedAt,
        note: step.note,
        logBytes: logBytes(step.name),
      })),
    })),
  };
}

const RETRY_STATUSES = new Set([404, 409, 429]);

/**
 * @param {{
 *   target: { url: string, key: string, secrets?: string[] } | null | Promise<{ url: string, key: string, secrets?: string[] } | null>,
 *   runId: string,
 *   trigger: "timer" | "manual",
 *   warn?: (message: string) => void,
 *   fetch?: typeof fetch,
 *   heartbeatMs?: number,
 *   requestTimeoutMs?: number,
 *   retryWindowMs?: number,
 *   drainMs?: number,
 *   backoff?: { initialMs: number, maxMs: number },
 *   secrets?: string[],
 *   now?: () => number,
 *   logDir?: string | null,
 *   logMs?: number,
 *   logWindowBytes?: number,
 * }} input `target` pode ser uma promessa (o 1Password pode demorar): nada e enviado antes dela, e `null` desliga o
 *   relator. `secrets` sao valores a esconder, alem da chave do destino e dos que o 1Password entregou. `logDir` e a
 *   pasta dos arquivos de log das etapas (sem ela o relator nao manda log e declara `logBytes` zero); `logMs` e o
 *   compasso do log (~2 s) e `logWindowBytes` o quanto do arquivo cada pedaco le no maximo.
 * @returns {{ observe: (state: object) => void, drain: (options?: { timeoutMs?: number }) => Promise<void>, runId: string }}
 */
export function createDeployReporter({
  target,
  runId,
  trigger,
  warn = defaultWarn,
  fetch: doFetch = globalThis.fetch,
  heartbeatMs = 30_000,
  requestTimeoutMs = 15_000,
  retryWindowMs = 10 * 60_000,
  drainMs = 5 * 60_000,
  backoff = { initialMs: 1000, maxMs: 30_000 },
  secrets = [],
  now = Date.now,
  logDir = null,
  logMs = 2000,
  logWindowBytes = LOG_WINDOW_BYTES,
}) {
  let destination = null;
  let closed = false;
  let finished = false;
  let latest = null;
  let version = 0;
  let sentVersion = 0;
  // A API ja confirmou (ou o relator desistiu de esperar) o registro da execucao: antes disso nenhum log sobe, porque a
  // API recusa log de execucao que nenhum instantaneo criou, e o final espera o log.
  let registered = false;
  let active = false;
  let sleeper = null;
  const idleWaiters = [];
  const warned = new Set();
  const teardown = new AbortController();
  // O log de cada etapa, pela identidade da etapa: `confirmed` e o deslocamento (em bytes do arquivo) que a API confirmou,
  // `size` o tamanho do arquivo na ultima vez que o relator olhou, `chunk` o pedaco em envio (o mesmo e reenviado ate
  // ser confirmado), `stalledAt` o tamanho em que a ultima tentativa so achou uma linha incompleta.
  const logs = new Map();

  const allSecrets = () => [...secrets, ...(destination?.secrets ?? []), destination?.key];
  const say = (message) => safeWarn(warn, redact(message, allSecrets()));
  const sayOnce = (key, message) => {
    if (warned.has(key)) return;
    warned.add(key);
    say(message);
  };

  // Os timers de recuo e de prazo NAO usam `unref`: o `await drain()` antes de um `process.exit(1)` precisa que o
  // processo continue vivo, senao o node sairia com 0 no meio da espera (e perderia o codigo de saida da falha).
  const heartbeat = setInterval(() => {
    if (closed || finished || !latest) return clearInterval(heartbeat);
    version++;
    kick();
  }, heartbeatMs);
  heartbeat.unref();

  // O compasso do log: olha o tamanho dos arquivos das etapas que rodam e acorda o envio se ha o que mandar.
  const logTicker = logDir
    ? setInterval(() => {
        if (closed) return clearInterval(logTicker);
        for (const entry of logs.values()) if (!entry.finished) entry.size = sizeOf(entry.file);
        if (nextWork()) kick();
      }, logMs)
    : null;
  logTicker?.unref();

  const shutdown = () => {
    closed = true;
    clearInterval(heartbeat);
    if (logTicker) clearInterval(logTicker);
    teardown.abort();
    if (sleeper) {
      clearTimeout(sleeper.timer);
      sleeper.wake();
    }
  };

  const sleep = (ms) =>
    new Promise((resolve) => {
      sleeper = { wake: resolve, timer: setTimeout(resolve, ms) };
    }).finally(() => {
      sleeper = null;
    });

  const ready = Promise.resolve(target).then(
    (resolved) => {
      destination = resolved ?? null;
      if (!destination) shutdown();
    },
    () => shutdown(),
  );

  const sizeOf = (path) => {
    try {
      return statSync(path).size;
    } catch {
      return 0;
    }
  };

  // Execucao encerrada: todo log e o que ficou no arquivo, e as linhas incompletas tambem sobem.
  const flushAll = () => latest !== null && latest.status !== "running";

  // O que a API tem de log, no espaco do arquivo, e o que o instantaneo declara: o que chegou, se o log foi desistido.
  const declaredBytes = (name) => {
    const entry = logs.get(name);
    if (!entry) return 0;
    return entry.dead ? entry.confirmed : entry.size;
  };

  // So ha o que mandar de uma etapa quando o arquivo cresceu alem do confirmado (e alem de onde a linha ficou pela metade).
  const logWork = (entry) =>
    !entry.dead && (entry.chunk !== null || (entry.size > entry.confirmed && (entry.size > entry.stalledAt || entry.finished || flushAll())));

  // O instantaneo final espera o log inteiro: a API so o aceita com o log que ele declara.
  const snapshotReady = () => {
    if (latest === null || latest.status === "running" || !registered) return true;
    for (const entry of logs.values()) if (!entry.dead && entry.confirmed < entry.size) return false;
    return true;
  };

  function nextWork() {
    if (version !== sentVersion && snapshotReady()) return { kind: "snapshot" };
    if (!registered) return null;
    for (const [name, entry] of logs) if (logWork(entry)) return { kind: "log", name, entry };
    return null;
  }

  // Enquanto a API nao registrou a execucao, o que se manda e um instantaneo `running` (o proprio, se ainda corre; senao
  // o mais novo reaberto): o final, que espera o log, so vai depois dele.
  const registration = () => (latest.status === "running" ? latest : { ...latest, status: "running", finishedAt: null, conclusion: null });

  const idle = () => !active && (closed || nextWork() === null);

  function kick() {
    if (active || closed) return;
    active = true;
    run().catch((error) => say(`o relator parou: ${error?.message ?? error}`));
  }

  async function run() {
    try {
      await ready;
      // Cada operacao (o instantaneo, o log de cada etapa) tem a propria janela de tentativas.
      const tries = new Map();
      while (!closed) {
        const work = nextWork();
        if (!work) break;
        const key = work.kind === "snapshot" ? "snapshot" : `log:${work.name}`;
        const track = tries.get(key) ?? { attempt: 0, windowStart: now() };
        tries.set(key, track);
        const sending = version;
        const registering = work.kind === "snapshot" && !registered && latest.status !== "running";
        const outcome = work.kind === "snapshot" ? await post(registering ? registration() : latest) : await sendLog(work.name, work.entry);
        if (closed) break;
        if (outcome === "disable") return shutdown();
        if (outcome === "retry") {
          // Falha de leitura do arquivo local nao some esperando a API: tem orcamento proprio e curto (~15 s com o recuo
          // normal), senao o log quebrado seguraria o instantaneo final ate o esvaziamento desistir.
          const readFailure = work.kind === "log" && work.entry.readFailed;
          if (readFailure ? track.attempt < READ_FAILURE_ATTEMPTS : now() - track.windowStart < retryWindowMs) {
            await sleep(Math.min(backoff.maxMs, backoff.initialMs * 2 ** track.attempt++));
            continue;
          }
          if (work.kind === "snapshot") say(`a API nao respondeu em ${Math.round(retryWindowMs / 60_000)} min; o relator desistiu desta atualizacao.`);
          else giveUpLog(work.name, work.entry, work.entry.readFailed ? "nao foi possivel ler o arquivo do log" : `a API nao respondeu em ${Math.round(retryWindowMs / 60_000)} min`);
        } else if (outcome === "ok") warned.delete("retry");
        else if (outcome === "drop" && work.kind === "log") giveUpLog(work.name, work.entry, "a API recusou o pedaco");
        if (work.kind === "snapshot") {
          // Desistir (400, janela esgotada) tambem encerra a espera pelo registro: o que vem depois segue o fluxo normal.
          registered = true;
          if (!registering) sentVersion = sending;
        }
        tries.delete(key);
      }
    } finally {
      active = false;
      if (idle()) for (const wake of idleWaiters.splice(0)) wake();
      else if (!closed) kick();
    }
  }

  function giveUpLog(name, entry, reason) {
    entry.dead = true;
    entry.chunk = null;
    say(`o log da etapa ${name} foi descartado a partir do byte ${entry.confirmed} (${reason}); o resto do deploy segue.`);
  }

  /**
   * Faz o pedido e o classifica: "ok" | "retry" | "drop" (desiste desta operacao) | "disable" (desliga o relator).
   * Devolve tambem o corpo JSON das respostas 2xx e 409, que o log usa para saber o tamanho da API.
   */
  async function request(path, payload, { dropLabel }) {
    const url = `${destination.url}/${path}`;
    try {
      const response = await doFetch(url, {
        method: "PUT",
        headers: { authorization: `Bearer ${destination.key}`, "content-type": "application/json" },
        body: payload,
        // Um 307/308 reenviaria o corpo (mensagem de commit, log) a outro endereco: o relato nunca segue redirecionamento.
        redirect: "error",
        signal: AbortSignal.any([AbortSignal.timeout(requestTimeoutMs), teardown.signal]),
      });
      const { status } = response;
      let json = null;
      if ((status >= 200 && status < 300) || status === 409) {
        try {
          json = typeof response.text === "function" ? JSON.parse(await response.text()) : null;
        } catch {}
      } else Promise.resolve(response.body?.cancel?.()).catch(() => {});
      if (status >= 200 && status < 300) return { outcome: "ok", status, json };
      if (status >= 500 || RETRY_STATUSES.has(status)) {
        sayOnce("retry", `a API respondeu ${status}; tentando de novo por ate ${Math.round(retryWindowMs / 60_000)} min.`);
        return { outcome: "retry", status, json };
      }
      if (status === 410) {
        // A API deu esta execucao como interrompida (sem relato por 10 minutos) ou ja removeu o log dela (retencao de 30
        // dias), e as duas coisas sao finais: o computador que voltou nao a reabre. Nao ha o que repetir; o relato desta
        // execucao acaba e o deploy segue.
        say("a API deu esta execucao como interrompida (sem relato por 10 minutos, ou com o log ja removido) e ela nao reabre; o relato foi desligado e o deploy segue.");
        return { outcome: "disable", status, json };
      }
      if (status === 401 || status === 403) {
        say(`a API recusou a chave de deploy (${status}); o relato foi desligado e o deploy segue.`);
        return { outcome: "disable", status, json };
      }
      sayOnce(`drop-${dropLabel}-${status}`, `a API recusou ${dropLabel} (${status}); esta atualizacao foi descartada.`);
      return { outcome: "drop", status, json };
    } catch (error) {
      if (/redirect/i.test(String(error?.cause?.message ?? ""))) {
        say("a API respondeu com um redirecionamento, que o relator nao segue (o corpo iria a outro endereco); o relato foi desligado e o deploy segue. Configure o endereco final do gateway.");
        return { outcome: "disable", status: 0, json: null };
      }
      if (!closed) sayOnce("retry", `falha ao falar com a API (${error?.cause?.code ?? error?.name ?? "erro"}); tentando de novo.`);
      return { outcome: "retry", status: 0, json: null };
    }
  }

  // "ok" | "retry" | "drop" | "disable"
  async function post(snapshot) {
    const secretsNow = allSecrets();
    // So o texto livre (mensagem do commit, conclusao, notas) e redigido: status, identidades e nomes sao do protocolo, e
    // trocar um deles por `***` faria a API recusar o instantaneo ou o log perder a etapa. A redacao vem antes do corte:
    // um segredo partido ao meio escaparia dela.
    const scrub = (text) => (typeof text === "string" ? cutText(redact(text, secretsNow)) : text);
    const withSizes = {
      ...snapshot,
      message: scrub(snapshot.message),
      conclusion: scrub(snapshot.conclusion),
      sessions: snapshot.sessions.map((session) => ({
        ...session,
        steps: session.steps.map((step) => ({ ...step, note: scrub(step.note), logBytes: declaredBytes(step.id) })),
      })),
    };
    const body = JSON.stringify(withSizes);
    return (await request(`${REPORT_PATH}/${encodeURIComponent(runId)}`, body, { dropLabel: "o relato" })).outcome;
  }

  /**
   * Le do arquivo, a partir do confirmado, o proximo pedaco: ate `logWindowBytes`, cortado na ultima linha inteira (a
   * linha pela metade espera, a menos que a etapa tenha acabado), sem partir um caractere UTF-8, sem NUL e com os
   * segredos trocados. O corte nunca cai no meio de uma credencial (le uma margem alem da janela para ver), e o texto
   * redigido tem de caber no teto do pedaco: senao a janela encolhe.
   * Devolve `null` quando nao ha o que mandar ainda (arquivo sem bytes novos, ou linha ainda incompleta) e LANCA quando
   * o arquivo nao abre ou nao le: erro de E/S nao e linha incompleta.
   */
  async function readChunk(entry) {
    let handle;
    try {
      handle = await open(entry.file, "r");
      const { size } = await handle.stat();
      entry.size = Math.max(entry.size, size);
      if (size <= entry.confirmed) return null;
      const complete = entry.finished || flushAll();
      const available = size - entry.confirmed;
      let window = Math.min(logWindowBytes, available);
      for (;;) {
        const length = Math.min(window + LOG_LOOKAHEAD_BYTES, available);
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, entry.confirmed);
        const data = buffer.subarray(0, bytesRead);
        const eof = entry.confirmed + bytesRead >= size;
        const span = Math.min(window, bytesRead);
        const atEnd = eof && span === bytesRead;
        let usable = span;
        if (!(atEnd && complete)) {
          const newline = data.subarray(0, span).lastIndexOf(0x0a);
          if (newline >= 0) usable = newline + 1;
          else if (atEnd) {
            // A ultima linha do arquivo ainda esta sendo escrita: espera o arquivo crescer.
            entry.stalledAt = size;
            return null;
          } else {
            usable = forcedCut(data, span);
          }
          usable = Math.max(1, safeCut(data, usable, eof, allSecrets()));
        }
        const text = redact(new TextDecoder("utf-8").decode(data.subarray(0, usable)).replaceAll("\0", ""), allSecrets());
        if (Buffer.byteLength(text, "utf8") <= LOG_CHUNK_MAX_BYTES || usable <= 1) return { offset: entry.confirmed, bytes: usable, text };
        window = Math.max(1, Math.floor(usable / 2));
      }
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  // "ok" | "retry" | "drop" | "disable"
  async function sendLog(name, entry) {
    if (entry.chunk === null) {
      try {
        entry.chunk = await readChunk(entry);
      } catch (error) {
        // Erro de E/S (o arquivo sumiu, nao le): recua e tenta de novo; sem recuperar na janela, o log da etapa para.
        entry.readFailed = true;
        sayOnce(`read-${name}`, `nao foi possivel ler o log da etapa ${name} (${error?.code ?? error?.name ?? "erro"}); tentando de novo.`);
        return "retry";
      }
      entry.readFailed = false;
      if (entry.chunk === null) return "ok";
    }
    const { offset, bytes, text } = entry.chunk;
    const path = `${REPORT_PATH}/${encodeURIComponent(runId)}/${LOG_SEGMENT}/${encodeURIComponent(name)}/log`;
    const result = await request(path, JSON.stringify({ offset, bytes, text }), { dropLabel: `o log da etapa ${name}` });
    if (closed) return result.outcome;
    if (result.outcome === "ok") {
      entry.confirmed = offset + bytes;
      entry.chunk = null;
      return "ok";
    }
    // Buraco: a API so tem `size` bytes, menos que o deslocamento do pedaco; reenvia dali, lendo o arquivo de novo.
    const size = result.json?.size;
    if (result.status === 409 && Number.isInteger(size) && size >= 0 && size < offset) {
      entry.confirmed = size;
      entry.chunk = null;
      return "ok";
    }
    return result.outcome;
  }

  return {
    runId,
    observe(state) {
      try {
        if (closed) return;
        latest = snapshotOf(state, { trigger });
        if (logDir) {
          for (const step of state.groups.flatMap((group) => group.steps)) {
            const entry = logs.get(step.name) ?? { file: join(logDir, step.log ?? `${step.name}.log`), confirmed: 0, size: 0, chunk: null, dead: false, finished: false, stalledAt: -1, readFailed: false };
            logs.set(step.name, entry);
            entry.finished = step.status !== "pending" && step.status !== "running";
            if (step.status !== "pending") entry.size = sizeOf(entry.file);
          }
        }
        version++;
        if (latest.status !== "running") finished = true;
        kick();
      } catch (error) {
        sayOnce("observe", `nao foi possivel montar o instantaneo: ${error?.message ?? error}`);
      }
    },
    /** Espera o que falta enviar por ate `timeoutMs` (padrao `drainMs`); estourado o prazo, avisa e desmonta tudo. Nunca lanca. */
    async drain({ timeoutMs = drainMs } = {}) {
      try {
        if (!idle()) {
          let timer;
          const timedOut = await Promise.race([
            new Promise((resolve) => idleWaiters.push(() => resolve(false))),
            new Promise((resolve) => {
              timer = setTimeout(resolve, timeoutMs, true);
            }),
          ]);
          clearTimeout(timer);
          if (timedOut) say(`prazo de esvaziamento estourado (${Math.round(timeoutMs / 1000)}s); o resultado do deploy nao muda.`);
        }
      } catch {}
      shutdown();
    },
  };
}
