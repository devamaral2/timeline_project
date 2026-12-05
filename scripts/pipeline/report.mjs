// O relator do deploy: manda ao Braid o andamento da execucao do pipeline (ADR 0031), para a tarefa de deploy subir
// e se atualizar sozinha, etapa por etapa, ate `completed` ou `failed`.
//
// Sem dependencias: so builtins do node e o `fetch` nativo, porque o pipeline roda de um clone que pode nao ter
// `node_modules` ainda. Nunca derruba, atrasa nem muda o resultado ou o codigo de saida do pipeline: toda falha vira
// aviso no log, cada pedido tem prazo, e o fim do processo espera o esvaziamento por um tempo limitado.
//
// Ligacao: `createRunState({ onChange: reporter.observe })` (run-state.mjs) chama `observe` a cada gravacao do estado.
// O relator guarda so o ultimo estado (fila de 1): um pedido por vez, sempre com o instantaneo mais novo.

const REPORT_PATH = "api/deploy-report/runs";
const KEY_PREFIX = "bdk_";
const SCOPE = "pipeline-runtime";
const URL_VAR = "DEPLOY_REPORT_API_URL";
const KEY_VAR = "DEPLOY_REPORT_DEVICE_KEY";
const MIN_SECRET_LENGTH = 6;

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
 * O ambiente das etapas do pipeline (testes, deploy, APK) sem o 1Password e sem o destino do relato: so o relator os
 * usa, e as etapas rodavam sem eles antes do relato existir (o `op.env` do servico os poe no ambiente do processo).
 */
export function withoutReportSecrets(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(OP_|DEPLOY_REPORT_)/.test(name)));
}

export const triggerOf = (options) => (options.ifChanged ? "timer" : "manual");

/**
 * O par endereco da API + chave de dispositivo, lido de um ambiente.
 * @returns {{ state: "ready", url: string, key: string } | { state: "absent" } | { state: "partial", missing: string[] } | { state: "invalid", reason: string }}
 */
export function readReportTarget(env) {
  const url = (env[URL_VAR] ?? "").trim();
  const key = (env[KEY_VAR] ?? "").trim();
  if (!url && !key) return { state: "absent" };
  if (!url || !key) return { state: "partial", missing: [url ? KEY_VAR : URL_VAR] };
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { state: "invalid", reason: `${URL_VAR} nao e um endereco valido` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { state: "invalid", reason: `${URL_VAR} precisa ser http ou https` };
  }
  if (!key.startsWith(KEY_PREFIX)) return { state: "invalid", reason: `${KEY_VAR} precisa comecar com ${KEY_PREFIX}` };
  return { state: "ready", url: url.replace(/\/+$/, ""), key };
}

async function loadFromOnePassword(source) {
  const { loadOnePasswordEnvironment } = await import("../onepassword/loader.mjs");
  return loadOnePasswordEnvironment(source);
}

/**
 * Resolve o destino do relato: primeiro pelo ambiente; na falta, pelo carregador do 1Password, no escopo
 * `pipeline-runtime`, DENTRO deste processo e com prazo duro. Uma queda do 1Password so desliga o relato: nunca
 * bloqueia o deploy, e as variaveis carregadas nao entram no ambiente dos testes. Devolve `null` (com um aviso) quando
 * nao ha destino.
 *
 * @param {{ env?: Record<string, string | undefined>, warn?: (message: string) => void, loadEnvironment?: (source: object) => Promise<{ env: Record<string, string | undefined> }>, deadlineMs?: number, onLingering?: () => void }} input
 *   `onLingering` e chamado quando o prazo estoura com o carregador ainda pendurado: quem chamou pode precisar forcar a saida.
 */
export async function resolveReportTarget({
  env = process.env,
  warn = defaultWarn,
  loadEnvironment = loadFromOnePassword,
  deadlineMs = 15_000,
  onLingering,
} = {}) {
  const interpret = (read, fromOnePassword) => {
    if (read.state === "ready") return { url: read.url, key: read.key };
    if (read.state === "partial") safeWarn(warn, `configuracao incompleta: falta ${read.missing[0]}; o deploy segue sem relato.`);
    else if (read.state === "invalid") safeWarn(warn, `${read.reason}; o deploy segue sem relato.`);
    else {
      const where = fromOnePassword ? "o Environment do 1Password nao tem" : "sem";
      safeWarn(warn, `${where} ${URL_VAR} e ${KEY_VAR}; o deploy segue sem relato.`);
    }
    return null;
  };

  const direct = readReportTarget(env);
  if (direct.state !== "absent") return interpret(direct, false);
  if (!env.OP_SERVICE_ACCOUNT_TOKEN || !env.OP_ENVIRONMENT_ID) return interpret(direct, false);

  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, deadlineMs, DEADLINE);
  });
  const secrets = [env.OP_SERVICE_ACCOUNT_TOKEN];
  // Copia agora: quem chamou pode mexer no ambiente enquanto o 1Password responde.
  const source = { ...env, ONEPASSWORD_SCOPE: SCOPE };
  try {
    const loaded = await Promise.race([Promise.resolve().then(() => loadEnvironment(source)), deadline]);
    if (loaded === DEADLINE) {
      try {
        onLingering?.();
      } catch {}
      safeWarn(warn, `o 1Password nao respondeu no prazo (${Math.round(deadlineMs / 1000)}s); o deploy segue sem relato.`);
      return null;
    }
    return interpret(readReportTarget(loaded?.env ?? {}), true);
  } catch (error) {
    safeWarn(warn, `${redact(String(error?.message ?? error), secrets)}; o deploy segue sem relato.`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const DEADLINE = Symbol("deadline");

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

const STATUS = { running: "running", passed: "completed", failed: "failed" };

/**
 * O instantaneo do estado da execucao, no formato do contrato estrito `DeployRunSnapshot` (@repo/contracts): o `sha`
 * vira `commit`, `passed` vira `completed`, `soft` vira `light`, a identidade da etapa e o nome. Copia tudo: o estado
 * continua mudando depois.
 */
export function snapshotOf(state, { trigger }) {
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
        logBytes: 0,
      })),
    })),
  };
}

const RETRY_STATUSES = new Set([404, 409, 429]);

/**
 * @param {{
 *   target: { url: string, key: string } | null | Promise<{ url: string, key: string } | null>,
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
 * }} input `target` pode ser uma promessa (o 1Password pode demorar): nada e enviado antes dela, e `null` desliga o
 *   relator. `secrets` sao valores a esconder, alem da chave do destino.
 * @returns {{ observe: (state: object) => void, drain: () => Promise<void>, runId: string }}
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
}) {
  let destination = null;
  let closed = false;
  let finished = false;
  let latest = null;
  let version = 0;
  let sentVersion = 0;
  let active = false;
  let sleeper = null;
  const idleWaiters = [];
  const warned = new Set();
  const teardown = new AbortController();

  const allSecrets = () => [...secrets, destination?.key];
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

  const shutdown = () => {
    closed = true;
    clearInterval(heartbeat);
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

  const idle = () => !active && (closed || version === sentVersion);

  function kick() {
    if (active || closed) return;
    active = true;
    run().catch((error) => say(`o relator parou: ${error?.message ?? error}`));
  }

  async function run() {
    try {
      await ready;
      let attempt = 0;
      let windowStart = now();
      while (!closed && version !== sentVersion) {
        const sending = version;
        const outcome = await post(latest);
        if (closed) break;
        if (outcome === "disable") return shutdown();
        if (outcome === "retry") {
          if (now() - windowStart < retryWindowMs) {
            await sleep(Math.min(backoff.maxMs, backoff.initialMs * 2 ** attempt++));
            continue;
          }
          say(`a API nao respondeu em ${Math.round(retryWindowMs / 60_000)} min; o relator desistiu desta atualizacao.`);
        } else if (outcome === "ok") warned.delete("retry");
        sentVersion = sending;
        attempt = 0;
        windowStart = now();
      }
    } finally {
      active = false;
      if (idle()) for (const wake of idleWaiters.splice(0)) wake();
      else if (!closed) kick();
    }
  }

  // "ok" | "retry" | "drop" (desiste desta atualizacao) | "disable" (desliga o relator)
  async function post(snapshot) {
    const url = `${destination.url}/${REPORT_PATH}/${encodeURIComponent(runId)}`;
    const secretsNow = allSecrets();
    const body = JSON.stringify(snapshot, (_key, value) => (typeof value === "string" ? redact(value, secretsNow) : value));
    try {
      const response = await doFetch(url, {
        method: "PUT",
        headers: { authorization: `Bearer ${destination.key}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.any([AbortSignal.timeout(requestTimeoutMs), teardown.signal]),
      });
      Promise.resolve(response.body?.cancel?.()).catch(() => {});
      const { status } = response;
      if (status >= 200 && status < 300) return "ok";
      if (status >= 500 || RETRY_STATUSES.has(status)) {
        sayOnce("retry", `a API respondeu ${status}; tentando de novo por ate ${Math.round(retryWindowMs / 60_000)} min.`);
        return "retry";
      }
      if (status === 401 || status === 403) {
        say(`a API recusou a chave de deploy (${status}); o relato foi desligado e o deploy segue.`);
        return "disable";
      }
      sayOnce(`drop-${status}`, `a API recusou o relato (${status}); esta atualizacao foi descartada.`);
      return "drop";
    } catch (error) {
      if (!closed) sayOnce("retry", `falha ao falar com a API (${error?.cause?.code ?? error?.name ?? "erro"}); tentando de novo.`);
      return "retry";
    }
  }

  return {
    runId,
    observe(state) {
      try {
        if (closed) return;
        latest = snapshotOf(state, { trigger });
        version++;
        if (latest.status !== "running") finished = true;
        kick();
      } catch (error) {
        sayOnce("observe", `nao foi possivel montar o instantaneo: ${error?.message ?? error}`);
      }
    },
    /** Espera o que falta enviar por ate `drainMs`; estourado o prazo, avisa e desmonta tudo. Nunca lanca. */
    async drain() {
      try {
        if (!idle()) {
          let timer;
          const timedOut = await Promise.race([
            new Promise((resolve) => idleWaiters.push(() => resolve(false))),
            new Promise((resolve) => {
              timer = setTimeout(resolve, drainMs, true);
            }),
          ]);
          clearTimeout(timer);
          if (timedOut) say(`prazo de esvaziamento estourado (${Math.round(drainMs / 1000)}s); o resultado do deploy nao muda.`);
        }
      } catch {}
      shutdown();
    },
  };
}
