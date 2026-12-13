import type { AgentRunDto, AgentRunStatus } from "./agent-run.dto";

export const AGENT_RUN_STATUSES = ["queued", "running", "awaiting_user", "succeeded", "failed", "cancelled"] as const satisfies readonly AgentRunStatus[];

/*
 * Tres perguntas, tres funcoes (ADR 0046):
 * - `isFinishedAgentRun`: terminou (succeeded, failed, cancelled);
 * - `isOpenAgentRun`: o worker a conduz (queued, running);
 * - `isActiveAgentRun`: aberta ou aguardando resposta (a faixa Em andamento).
 * `awaiting_user` e ativa, mas nem aberta nem terminada.
 */

/** A execucao nao muda mais de estado. `awaiting_user` nao e final: a resposta da pessoa abre a execucao seguinte (ADR 0046). */
export function isFinishedAgentRun(status: AgentRunStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

/**
 * O worker ainda conduz a execucao: espera na fila ou roda. E o que se cancela como fila ou rodando, o que o varredor das
 * execucoes travadas olha e o que a tela relê sozinha. `awaiting_user` nao entra: nada anda ate a pessoa responder.
 */
export function isOpenAgentRun(status: AgentRunStatus): boolean {
  return status === "queued" || status === "running";
}

/**
 * O predicado de **thread ativa** (a faixa Em andamento): na fila, rodando ou aguardando resposta. E o unico; quem quer so
 * "o servidor trabalha" usa `isOpenAgentRun`.
 */
export function isActiveAgentRun(status: AgentRunStatus): boolean {
  return isOpenAgentRun(status) || status === "awaiting_user";
}

/** O tipo da atualizacao que fecha a execucao: o stream termina depois dela. */
export const AGENT_RUN_FINISHED_UPDATE = "run.finished";

/** O tipo de execucao que o `POST /api/agent-runs` cria: o agente geral. */
export const DEFAULT_AGENT_RUN_KIND = "general-agent";

/**
 * O parametro de query com que um cliente diz que conhece `awaiting_user` nas rotas de execucao (`GET /api/agent-runs`,
 * `GET /api/agent-runs/:id` e `PUT /api/agent-runs/:id/situation`): `?acceptStatus=awaiting_user`. Sem ele, a rota devolve
 * `legacyAgentRun` (ADR 0046). As rotas da thread (`/api/threads*`) sempre devolvem o valor novo.
 */
export const ACCEPT_AWAITING_USER_QUERY = "acceptStatus";
export const ACCEPT_AWAITING_USER_VALUE = "awaiting_user";

/**
 * A execucao como os clientes publicados a leem, que so conhecem cinco status: Aguardando resposta vira Concluida com a fase
 * `waiting` (a fase que `RequestDto` ja le como "o agente perguntou algo"), sem perder a fase que a execucao tenha. Os outros
 * status passam como vieram.
 */
export function legacyAgentRun<T extends Pick<AgentRunDto, "status" | "phase">>(run: T): T {
  if (run.status !== "awaiting_user") return run;
  return { ...run, status: "succeeded", phase: run.phase ?? "waiting" };
}
