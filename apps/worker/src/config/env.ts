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
   * O arquivo de sinal de vida do laco de jobs (`WORKER_ALIVE_FILE`, #453): a sonda do container olha a idade dele. So o
   * manifesto de producao o define; em desenvolvimento nada e escrito.
   */
  aliveFile?: string;
  /**
   * O provedor e o modelo do agente geral (`AGENT_LLM_PROVIDER` e `AGENT_LLM_MODEL`), do catalogo do pi-ai. As credenciais
   * saem das variaveis do provedor (`OPENROUTER_API_KEY`...). Sem eles, o worker sobe e recusa cada execucao com a
   * razao: nao ha chave nem modelo no codigo.
   */
  agentLlmProvider?: string;
  agentLlmModel?: string;
  /**
   * O agente geral com papeis roda no worker (ADR 0050, opcao B). As tools de dominio chegam pelo MCP do app (ADR 0053):
   * `BRAID_MCP_URL` e o token por execucao que o worker assina com `AGENT_RUN_TOKEN_SECRET` (validade `AGENT_RUN_TOKEN_TTL_MS`).
   * Sem um dos dois o papel segue sem as tools do app e o log diz `capability.unavailable`. O `coder` usa o box do usuario da execucao
   * (ADR 0057): `AGENT_BOX_NAMESPACE` (o namespace dos boxes no cluster) ou `AGENT_LOCAL_BOX_URL` (o box local, sem o caminho), e a
   * credencial: o token do auth (`AUTH_INTERNAL_URL`, abaixo) ou, sem ele, `AGENT_BOX_MASTER_SECRET` (o segredo mestre, de que sai o de
   * cada box). Sem o endereco e uma credencial, o `coder` roda como `researcher` (`role.applied`, `no_workspace`). As chaves dos MCPs externos
   * (`EXA_API_KEY`, `FIRECRAWL_API_KEY`, `GITHUB_MCP_TOKEN`, `AI_MEMORY_URL`) sao lidas de `process.env` na hora de conectar.
   */
  /**
   * O modelo barato na nuvem (`FREE_MODEL_API_KEY` e `FREE_MODEL`, spec #432), que confere o conteudo de fora. Sem a chave o worker
   * sobe, avisa no terminal e o conteudo de fora fica retido.
   */
  freeModel: { apiKey?: string; model?: string };
  /** O endereco do ai-memory desta instalacao (`AI_MEMORY_URL`): a chave dele, que e de cada pessoa, e conferida nele. */
  aiMemoryUrl?: string;
  agentRun: { appMcpUrl?: string; boxMasterSecret?: string; boxNamespace?: string; localBoxUrl?: string; runTokenSecret?: string; runTokenTtlMs?: number };
  /**
   * A porta interna do auth (`AUTH_INTERNAL_URL`, ADR 0061), de onde o `agents/run-token` pede o token por execucao assinado pelo
   * auth. Sem ela (a producao, ate o ticket 8/9) vale o caminho anterior, com o token que o proprio worker assina.
   */
  authInternalUrl?: string;
  /**
   * O endereco interno do auth (`AUTH_SERVICE_URL`), so com o `authInternalUrl`: e por ele que o worker chama o MCP do app
   * (`<auth>/mcp`, o mesmo caminho da chave de acesso), com o token por execucao que o auth assina.
   */
  authServiceUrl?: string;
  /**
   * O arquivo da credencial de conta de servico do Kubernetes (`AUTH_CREDENTIAL_FILE`, ADR 0069), montado so no container do
   * worker em producao. Sem ele (desenvolvimento), a porta interna confia no chamador local.
   */
  authCredentialFile?: string;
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

/** Uma URL http(s) opcional (`BRAID_MCP_URL`, `AGENT_LOCAL_BOX_URL`); um valor que nao vale derruba a subida. */
function httpUrl(source: Source, name: string): string | undefined {
  const value = text(source, name);
  if (value === undefined) return undefined;
  try {
    if (!/^https?:$/.test(new URL(value).protocol)) throw new Error("protocolo");
  } catch {
    throw new Error(`${name} precisa ser uma URL http(s) (recebi "${value}")`);
  }
  return value;
}

/** O MCP do app, o box e o segredo dos tokens por execucao; um valor que nao vale derruba a subida. */
function agentRun(source: Source): WorkerEnv["agentRun"] {
  const appMcpUrl = httpUrl(source, "BRAID_MCP_URL");
  const localBoxUrl = httpUrl(source, "AGENT_LOCAL_BOX_URL");
  const boxNamespace = text(source, "AGENT_BOX_NAMESPACE");
  if (boxNamespace !== undefined && !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(boxNamespace)) {
    throw new Error(`AGENT_BOX_NAMESPACE precisa ser um rotulo DNS (recebi "${boxNamespace}")`);
  }
  const boxMasterSecret = text(source, "AGENT_BOX_MASTER_SECRET");
  if (boxMasterSecret !== undefined && boxMasterSecret.length < 32) {
    throw new Error("AGENT_BOX_MASTER_SECRET precisa ter pelo menos 32 caracteres");
  }
  const runTokenSecret = text(source, "AGENT_RUN_TOKEN_SECRET");
  if (runTokenSecret !== undefined && runTokenSecret.length < 32) {
    throw new Error("AGENT_RUN_TOKEN_SECRET precisa ter pelo menos 32 caracteres");
  }
  // O segredo do box de um usuario nao pode ser o mesmo do MCP do app: um box tomado assinaria token aceito pelo MCP.
  if (boxMasterSecret !== undefined && boxMasterSecret === runTokenSecret) {
    throw new Error("AGENT_BOX_MASTER_SECRET precisa ser diferente do AGENT_RUN_TOKEN_SECRET");
  }
  const ttl = text(source, "AGENT_RUN_TOKEN_TTL_MS");
  return {
    ...(appMcpUrl === undefined ? {} : { appMcpUrl }),
    ...(boxMasterSecret === undefined ? {} : { boxMasterSecret }),
    ...(boxNamespace === undefined ? {} : { boxNamespace }),
    ...(localBoxUrl === undefined ? {} : { localBoxUrl }),
    ...(runTokenSecret === undefined ? {} : { runTokenSecret }),
    ...(ttl === undefined ? {} : { runTokenTtlMs: positiveInteger(source, "AGENT_RUN_TOKEN_TTL_MS", 0) }),
  };
}

function freeModel(source: Source): WorkerEnv["freeModel"] {
  const apiKey = text(source, "FREE_MODEL_API_KEY");
  const model = text(source, "FREE_MODEL");
  return { ...(apiKey === undefined ? {} : { apiKey }), ...(model === undefined ? {} : { model }) };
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
    aliveFile: text(source, "WORKER_ALIVE_FILE"),
    agentLlmProvider: text(source, "AGENT_LLM_PROVIDER"),
    agentLlmModel: text(source, "AGENT_LLM_MODEL"),
    freeModel: freeModel(source),
    aiMemoryUrl: text(source, "AI_MEMORY_URL"),
    agentRun: agentRun(source),
    ...authIssuer(source),
  };
}

/** O emissor do token por execucao (ADR 0061) e o auth por onde o token vale; sem a porta interna, nenhum dos dois. */
function authIssuer(source: Source): Pick<WorkerEnv, "authInternalUrl" | "authServiceUrl" | "authCredentialFile"> {
  const authInternalUrl = httpUrl(source, "AUTH_INTERNAL_URL");
  if (authInternalUrl === undefined) return {};
  const authCredentialFile = text(source, "AUTH_CREDENTIAL_FILE");
  return {
    authInternalUrl,
    authServiceUrl: httpUrl(source, "AUTH_SERVICE_URL") ?? "http://127.0.0.1:3002",
    ...(authCredentialFile === undefined ? {} : { authCredentialFile }),
  };
}
