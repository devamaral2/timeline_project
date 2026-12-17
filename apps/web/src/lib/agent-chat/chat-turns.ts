import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import type { AnswerAgent } from "./chat-types";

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
    ...(view.message ? { message: view.message } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
    ...(view.cache ? { cache: view.cache } : {}),
  }];
}

/** O turno como um pedido: a identidade da conversa com o que o turno fez (o que `ProcessAnswer` e `applyView` leem). */
export function turnView(conversation: RequestDto, turn: RequestTurnDto): RequestDto {
  const {
    turns: _turns,
    message: _message,
    errorCode: _errorCode,
    progress: _progress,
    trace: _trace,
    cache: _cache,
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
    ...(turn.message ? { message: turn.message } : {}),
    ...(turn.errorCode ? { errorCode: turn.errorCode } : {}),
    ...(turn.progress ? { progress: turn.progress } : {}),
    ...(turn.trace ? { trace: turn.trace } : {}),
    ...(turn.cache ? { cache: turn.cache } : {}),
  };
}

/**
 * A rota do pedido e a de um agente (de modo ou o Claude local): o pedido nao tem passos gravados e a resposta vem inteira.
 */
export function agentOf(route: RequestDto["route"]): AnswerAgent | null {
  return route === "model" || route === "local" ? route : null;
}
