import { isSuccessRequestStatus } from "@repo/contracts";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import type { AgentChatMessage, AnswerAgent } from "./chat-types";

/**
 * Os turnos de uma conversa como o chat os le: `turns` em ordem (o topo espelha o ultimo) ou, num pedido sem eles, o
 * proprio pedido como um turno so.
 */
export function turnsOf(view: RequestDto): RequestTurnDto[] {
  if (view.turns && view.turns.length > 0) return view.turns;
  return [{
    id: view.turnId ?? view.id,
    route: view.route,
    status: view.status,
    text: view.text ?? view.title,
    createdAt: view.createdAt,
    ...(isOpenRequest(view.status) ? {} : { finishedAt: view.updatedAt }),
    steps: view.steps,
    entities: view.entities,
    ...(view.scheduledTasks ? { scheduledTasks: view.scheduledTasks } : {}),
    ...(view.message ? { message: view.message } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
    ...(view.cache ? { cache: view.cache } : {}),
  }];
}

/** O turno como um pedido, com o que so o turno diz: a execucao, o agente e quem respondeu. */
export type ChatTurnView = RequestDto & Partial<Pick<RequestTurnDto, "runId" | "agent" | "answeredBy">>;

/** O turno como um pedido: a identidade da conversa com o que o turno fez (o que `ProcessAnswer` e `applyView` leem). */
export function turnView(conversation: RequestDto, turn: RequestTurnDto): ChatTurnView {
  const {
    turns: _turns,
    message: _message,
    errorCode: _errorCode,
    progress: _progress,
    trace: _trace,
    cache: _cache,
    draft: _draft,
    options: _options,
    scheduledTasks: _scheduledTasks,
    text: _text,
    ...base
  } = conversation;
  return {
    ...base,
    turnId: turn.id,
    route: turn.route,
    status: turn.status,
    text: turn.text,
    steps: turn.steps,
    entities: turn.entities,
    ...(turn.scheduledTasks ? { scheduledTasks: turn.scheduledTasks } : {}),
    ...(turn.message ? { message: turn.message } : {}),
    ...(turn.errorCode ? { errorCode: turn.errorCode } : {}),
    ...(turn.progress ? { progress: turn.progress } : {}),
    ...(turn.trace ? { trace: turn.trace } : {}),
    ...(turn.cache ? { cache: turn.cache } : {}),
    ...(turn.draft ? { draft: turn.draft } : {}),
    ...(turn.options ? { options: turn.options } : {}),
    ...(turn.runId ? { runId: turn.runId } : {}),
    ...(turn.agent ? { agent: turn.agent } : {}),
    ...(turn.answeredBy ? { answeredBy: turn.answeredBy } : {}),
  };
}

/** A vista do turno que o topo da conversa descreve agora; sem os turnos, o proprio pedido. */
export function currentTurnView(view: RequestDto): ChatTurnView {
  const turn = view.turns?.find((candidate) => candidate.id === view.turnId);
  return turn ? turnView(view, turn) : view;
}

/**
 * A vista do turno que o chat acompanha, que pode nao ser o ultimo da conversa: a continuacao depois de uma decisao entra na
 * fila atras dele. Sem o turno entre os lidos, a conversa como veio.
 */
export function ownTurnView(view: RequestDto, turnId: string): RequestDto {
  const turn = view.turns?.find((candidate) => candidate.id === turnId);
  return turn && turn.id !== view.turnId ? turnView(view, turn) : view;
}

/**
 * Quem a resposta diz que respondeu: o modelo (o registro do turno ou, sem ele, a escolha do pedido), o projeto da conversa e, no
 * chat local, o programa do computador. Com a execucao, por onde o chat pendura nela os pedidos de aprovacao.
 */
export function answerSource(view: ChatTurnView): Pick<Extract<AgentChatMessage, { role: "assistant" }>, "model" | "project" | "local" | "runId"> {
  const model = view.answeredBy ?? view.model;
  return { ...(model ? { model } : {}), project: view.project, ...(view.route === "local" && view.local ? { local: view.local } : {}), ...(view.runId ? { runId: view.runId } : {}) };
}

/**
 * A rota do pedido e a de um agente (de modo ou o Claude local): o pedido nao tem passos gravados e a resposta vem inteira.
 */
export function agentOf(route: RequestDto["route"]): AnswerAgent | null {
  return route === "model" || route === "local" ? route : null;
}

/**
 * O turno parou numa pergunta do agente (ADR 0046): a execucao `awaiting_user` chega a API de pedidos como `waiting`, com a
 * pergunta na mensagem. Para o chat a vez e da pessoa: o turno sai do acompanhamento, a pergunta entra como a fala do
 * agente e a mensagem seguinte da conversa e a resposta. `waiting` sem mensagem (um turno que ainda espera algo) segue aberto.
 */
export function asksUser(view: Pick<RequestDto, "status" | "message">): boolean {
  return view.status === "waiting" && Boolean(view.message?.trim());
}

/** O turno ainda anda: o chat segue relendo e a linha de status mostra o passo. Parado numa pergunta, nao anda. */
export function turnRunning(view: Pick<RequestDto, "status" | "message">): boolean {
  return isOpenRequest(view.status) && !asksUser(view);
}

/** O turno terminou com uma fala do agente: a resposta, ou a pergunta que ele fez a pessoa. */
export function turnAnswered(view: Pick<RequestDto, "status" | "message">): boolean {
  return isSuccessRequestStatus(view.status) || asksUser(view);
}
