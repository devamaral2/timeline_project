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
   * O agente geral com papeis roda no worker (ADR 0050, opcao B). As tools de dominio e o computador do `coder` usam o token
   * por execucao que o auth emite (`AUTH_INTERNAL_URL`, abaixo): o MCP do app pelo auth (`AUTH_SERVICE_URL/mcp`) e o
   * computador de cada pessoa, que o auth liga e cujo endereco responde. Sem isso o papel segue sem as tools do app e o `coder`
   * roda como `researcher` (`role.applied`, `no_workspace` ou `box_unavailable`). No modo local (`pnpm dev`), o box do dono fica em
   * `AGENT_LOCAL_BOX_URL` e usa o mesmo token do auth. Os MCPs externos usam a chave que a pessoa salvou no vault e os enderecos
   * de `config/mcp.json`: nada deles vem do ambiente.
   */
  /**
   * O modelo barato na nuvem (`FREE_MODEL_API_KEY` e `FREE_MODEL`, spec #432), que confere o conteudo de fora. Sem a chave o worker
   * sobe, avisa no terminal e o conteudo de fora fica retido. `FREE_VISION_MODEL` e o modelo que olha as imagens e capturas de
   * tela dessa conferencia (ADR 0062); sem valor vale o padrao do codigo.
   */
  freeModel: { apiKey?: string; model?: string; visionModel?: string };
  agentRun: { localBoxUrl?: string };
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

/** Uma URL http(s) opcional (`AGENT_LOCAL_BOX_URL`); um valor que nao vale derruba a subida. */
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

/** O box local do dono (modo local); um valor que nao vale derruba a subida. */
function agentRun(source: Source): WorkerEnv["agentRun"] {
  const localBoxUrl = httpUrl(source, "AGENT_LOCAL_BOX_URL");
  return localBoxUrl === undefined ? {} : { localBoxUrl };
}

function freeModel(source: Source): WorkerEnv["freeModel"] {
  const apiKey = text(source, "FREE_MODEL_API_KEY");
  const model = text(source, "FREE_MODEL");
  const visionModel = text(source, "FREE_VISION_MODEL");
  return {
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(model === undefined ? {} : { model }),
    ...(visionModel === undefined ? {} : { visionModel }),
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
    aliveFile: text(source, "WORKER_ALIVE_FILE"),
    freeModel: freeModel(source),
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
