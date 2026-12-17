import { agentsCancelPollMs, agentsDatabasePath, agentsLeaseMs } from "@repo/agents/store";
import { DEPLOY_SWEEP_INTERVAL_MS } from "@repo/domain";
import { appDatabasePath } from "@repo/domain/persistence";

export interface WorkerEnv {
  /** `app.db` (o `api.sqlite`): `API_DATABASE_PATH`, o mesmo valor da API. */
  appDatabasePath: string;
  /** `agents.db`: `AGENTS_DATABASE_PATH`. */
  agentsDatabasePath: string;
  /** De quanto em quanto tempo o laco dos agentes olha a fila. */
  agentsPollMs: number;
  agentsConcurrency: number;
  /** O lease de cada job pego; o batimento que o renova e um terco dele. */
  agentsLeaseMs: number;
  /** De quanto em quanto tempo o worker olha o pedido de cancelamento (outro processo): a latencia do cancelar. */
  agentsCancelPollMs: number;
  deploySweepMs: number;
  /** De quanto em quanto tempo a varredura das tarefas agendadas (ADR 0036) olha o que venceu. */
  scheduledSweepMs: number;
  /**
   * O provedor e o modelo do agente geral (`AGENT_LLM_PROVIDER` e `AGENT_LLM_MODEL`), do catalogo do pi-ai. As credenciais
   * saem das variaveis do provedor (`OPENROUTER_API_KEY`...). Sem eles, o worker sobe e recusa cada execucao com a
   * razao: nao ha chave nem modelo no codigo.
   */
  agentLlmProvider?: string;
  agentLlmModel?: string;
  /**
   * O servico do agente (ADR 0050): `AGENT_SERVICE_URL` e o Bearer `AGENT_SERVICE_TOKEN`. Sem a URL o destino `agent` roda no
   * proprio worker, como sempre; com ela, o laco roda no servico. As ferramentas de dominio chegam pelo MCP do app (ADR 0053),
   * com o token por execucao que o worker assina com `AGENT_RUN_TOKEN_SECRET`; sem o segredo o servico roda so com as capabilities
   * sem dominio.
   */
  agentService?: { url: string; token: string; runTokenSecret?: string; runTokenTtlMs?: number };
  /**
   * O agente geral com papeis roda no worker (ADR 0050, opcao B). As tools de dominio chegam pelo MCP do app (ADR 0053):
   * `BRAID_MCP_URL` e o token por execucao que o worker assina com `AGENT_RUN_TOKEN_SECRET` (validade `AGENT_RUN_TOKEN_TTL_MS`).
   * Sem um dos dois o papel segue sem as tools do app e o log diz `capability.unavailable`. `AGENT_BOX_URL` e o box do `coder`
   * (`apps/agent-box`, sem o caminho): com ele e o segredo o `coder` tem arquivos e shell; sem ele roda como `researcher`
   * (`role.applied`, `no_workspace`). As chaves dos MCPs externos
   * (`EXA_API_KEY`, `FIRECRAWL_API_KEY`, `GITHUB_MCP_TOKEN`, `AI_MEMORY_URL`) sao lidas de `process.env` na hora de conectar.
   */
  agentRun: { appMcpUrl?: string; boxUrl?: string; runTokenSecret?: string; runTokenTtlMs?: number };
}

type Source = Record<string, string | undefined>;

function positiveInteger(source: Source, key: string, fallback: number): number {
  const raw = source[key];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${key} precisa ser um inteiro positivo (recebi "${raw}")`);
  return value;
}

function text(source: Source, key: string): string | undefined {
  const value = source[key]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

/** A URL do servico do agente (http, https, ws ou wss) e o token dele; a URL sem o token, ou uma URL que nao e uma, derruba a subida. */
function agentService(source: Source): WorkerEnv["agentService"] {
  const url = text(source, "AGENT_SERVICE_URL");
  if (url === undefined) return undefined;
  try {
    if (!/^(https?|wss?):$/.test(new URL(url).protocol)) throw new Error("protocolo");
  } catch {
    throw new Error(`AGENT_SERVICE_URL precisa ser uma URL http(s) ou ws(s) (recebi "${url}")`);
  }
  const token = text(source, "AGENT_SERVICE_TOKEN");
  if (token === undefined) throw new Error("AGENT_SERVICE_TOKEN e obrigatorio quando AGENT_SERVICE_URL esta definido");
  const runTokenSecret = text(source, "AGENT_RUN_TOKEN_SECRET");
  if (runTokenSecret !== undefined && runTokenSecret.length < 32) {
    throw new Error("AGENT_RUN_TOKEN_SECRET precisa ter pelo menos 32 caracteres");
  }
  if (runTokenSecret === undefined) return { url, token };
  // A validade do token cobre a execucao inteira: sem valor, o padrao do `signRunToken` (6 h).
  const ttl = text(source, "AGENT_RUN_TOKEN_TTL_MS");
  return ttl === undefined ? { url, token, runTokenSecret } : { url, token, runTokenSecret, runTokenTtlMs: positiveInteger(source, "AGENT_RUN_TOKEN_TTL_MS", 0) };
}

/** O MCP do app e o segredo dos tokens por execucao; um valor que nao vale derruba a subida. */
function agentRun(source: Source): WorkerEnv["agentRun"] {
  const appMcpUrl = text(source, "BRAID_MCP_URL");
  if (appMcpUrl !== undefined) {
    try {
      if (!/^https?:$/.test(new URL(appMcpUrl).protocol)) throw new Error("protocolo");
    } catch {
      throw new Error(`BRAID_MCP_URL precisa ser uma URL http(s) (recebi "${appMcpUrl}")`);
    }
  }
  const boxUrl = text(source, "AGENT_BOX_URL");
  if (boxUrl !== undefined) {
    try {
      if (!/^https?:$/.test(new URL(boxUrl).protocol)) throw new Error("protocolo");
    } catch {
      throw new Error(`AGENT_BOX_URL precisa ser uma URL http(s) (recebi "${boxUrl}")`);
    }
  }
  const runTokenSecret = text(source, "AGENT_RUN_TOKEN_SECRET");
  if (runTokenSecret !== undefined && runTokenSecret.length < 32) {
    throw new Error("AGENT_RUN_TOKEN_SECRET precisa ter pelo menos 32 caracteres");
  }
  const ttl = text(source, "AGENT_RUN_TOKEN_TTL_MS");
  return {
    ...(appMcpUrl === undefined ? {} : { appMcpUrl }),
    ...(boxUrl === undefined ? {} : { boxUrl }),
    ...(runTokenSecret === undefined ? {} : { runTokenSecret }),
    ...(ttl === undefined ? {} : { runTokenTtlMs: positiveInteger(source, "AGENT_RUN_TOKEN_TTL_MS", 0) }),
  };
}

/** Le o ambiente do worker. Um valor que nao vale derruba a subida: um intervalo errado nao pode passar calado. */
export function getWorkerEnv(source: Source = process.env): WorkerEnv {
  return {
    appDatabasePath: appDatabasePath(source),
    agentsDatabasePath: agentsDatabasePath(source),
    agentsPollMs: positiveInteger(source, "WORKER_AGENTS_POLL_MS", 500),
    agentsConcurrency: positiveInteger(source, "WORKER_AGENTS_CONCURRENCY", 4),
    agentsLeaseMs: agentsLeaseMs(source),
    agentsCancelPollMs: agentsCancelPollMs(source),
    deploySweepMs: positiveInteger(source, "WORKER_DEPLOY_SWEEP_MS", DEPLOY_SWEEP_INTERVAL_MS),
    scheduledSweepMs: positiveInteger(source, "WORKER_SCHEDULED_SWEEP_MS", 30_000),
    agentLlmProvider: text(source, "AGENT_LLM_PROVIDER"),
    agentLlmModel: text(source, "AGENT_LLM_MODEL"),
    agentService: agentService(source),
    agentRun: agentRun(source),
  };
}
