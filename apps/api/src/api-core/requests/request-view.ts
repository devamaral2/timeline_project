import type { AgentProfileName, AgentTraceDto, AgentTraceStatus, ArtifactType, RequestDto, RequestStepDto, TurnResponderDto } from "@repo/contracts";
import { isChatKind, isOpenAgentStatus } from "../../domain/agent-status";
import { isModelProvider } from "../dto/task.dto";
import { stepLabel, uiConfig } from "./request-config";
import type { RequestEntityRecord, RequestRecord, StepRecord, StepStatus } from "./request-store";
import { profileOf } from "./request-steps";
import { toRequestTrace } from "./request-trace";

const TRACE_STEP_STATUS: Record<AgentTraceStatus, StepStatus> = {
  pending: "queued", running: "running", done: "completed", failed: "failed",
};

/** O que o job vivo do pedido publica enquanto trabalha; some com ele. */
export interface RequestProgress {
  trace?: AgentTraceDto;
}

function messageOf(request: RequestRecord): string | undefined {
  if (request.answer) return request.answer;
  if (request.failedSteps.length > 0) {
    return request.failedSteps
      .map((step) => uiConfig.failure.replace("{{label}}", stepLabel(step.agent).toLowerCase()))
      .join("\n");
  }
  return request.status === "failed" ? uiConfig.requestFailed : undefined;
}

/** No Hermes e no modo modelo nao ha passos gravados: o que pensaram e as ferramentas que usaram saem do rastro. */
function traceSteps(trace: AgentTraceDto | undefined, route: "hermes" | "model" | "local"): RequestStepDto[] {
  return (trace?.entries ?? [])
    .filter((entry) => entry.kind === "thought" || entry.kind === "tool" || entry.kind === "agent")
    .map((entry) => ({
      id: entry.id, agent: entry.source ?? route, label: entry.label, status: TRACE_STEP_STATUS[entry.status],
    }));
}

/**
 * Quem respondeu o turno, so com o que o turno gravou. No Hermes (`hermes`), o modelo e o provedor sao os do rastro: os
 * que a execucao disse ou, sem isso, os configurados nele; sem provedor no rastro, o OpenRouter, por onde ele roda. Um
 * provedor que o app nao conhece deixa o turno sem modelo, para nao desenhar a marca errada. No modo modelo vale a escolha. Na rota por passos so houve modelo se houve passo (a acao sobre a
 * propria conversa e da API com o JEV, que so roteia): a escolha da conversa ou, sem ela, o modelo fixo do servidor,
 * pelo OpenRouter, com o nome que o raciocinio de um passo guardou.
 */
export function answeredBy(record: RequestRecord, steps: readonly StepRecord[]): TurnResponderDto | undefined {
  if (record.route === "hermes") {
    const said = (label: string) => record.trace?.fields.find((field) => field.label === label)?.value;
    const provider = said("Provedor");
    const model = said("Modelo");
    if (provider && !isModelProvider(provider)) return { provider: "openrouter", hermes: true };
    return { provider: isModelProvider(provider) ? provider : "openrouter", ...(model ? { model } : {}), hermes: true };
  }
  // A conversa local (ADR 0032) e do Claude Code da maquina da pessoa: Anthropic, com o modelo que o desktop relatou.
  if (record.route === "local") {
    const model = record.trace?.fields.find((field) => field.label === "Modelo")?.value;
    return { provider: "anthropic", ...(model ? { model } : {}) };
  }
  if (record.route !== "model" && (record.route !== "steps" || steps.length === 0)) return undefined;
  if (record.model) return { provider: record.model.provider, model: record.model.model };
  if (record.route === "model") return undefined;
  const model = steps.flatMap((step) => step.thoughts ?? []).find((thought) => thought.model)?.model;
  return { provider: "openrouter", ...(model ? { model } : {}) };
}

/** O perfil de agente que atendeu o turno: o do passo que um perfil executou. */
export function agentOf(steps: readonly Pick<StepRecord, "agent">[]): AgentProfileName | undefined {
  return steps.flatMap((step) => profileOf(step.agent) ?? []).at(-1);
}

/**
 * O que o cliente mostra de um pedido: a caixa com os passos, toda com texto predefinido, o que foi tocado e a
 * resposta. O contrato e compartilhado. `withTrace: false` deixa o rastro de fora (a lista de pedidos).
 */
export function toRequestDto(
  request: RequestRecord,
  steps: readonly StepRecord[],
  entities: readonly RequestEntityRecord[],
  options: { progress?: RequestProgress; withTrace?: boolean } = {},
): RequestDto {
  const message = messageOf(request);
  const open = isOpenAgentStatus(request.status);
  const trace = request.route === "steps"
    ? toRequestTrace(request, steps, entities, message)
    : request.trace ?? (open ? options.progress?.trace : undefined);
  const stepDtos: RequestStepDto[] = request.route === "hermes" || request.route === "model" || request.route === "local"
    ? traceSteps(trace, request.route)
    : steps.map((step) => ({
      id: step.id, agent: step.agent, label: step.label, status: step.status,
      ...(step.errorCode ? { errorCode: step.errorCode } : {}),
      ...(step.result ? { result: step.result } : {}),
    }));
  const agent = agentOf(steps);
  const current = open ? stepDtos.filter((step) => step.status === "running").at(-1)?.label : undefined;
  return {
    id: request.id,
    kind: request.kind,
    route: request.route,
    status: request.status,
    title: request.title,
    project: { ...request.project },
    ...(request.situation ? { situation: request.situation } : {}),
    ...(request.sessionId ? { sessionId: request.sessionId } : {}),
    ...(request.turnId ? { turnId: request.turnId } : {}),
    ...(request.localSessionId ? { localSessionId: request.localSessionId } : {}),
    ...(isChatKind(request.kind) ? { skipReview: request.skipReview !== false && request.bookmarked !== true, bookmarked: request.bookmarked === true } : {}),
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    text: request.prompt,
    steps: stepDtos,
    entities: entities.map((entity) => ({
      kind: entity.kind, id: entity.id, name: entity.summary.name,
      ...(entity.summary.artifactType ? { artifactType: entity.summary.artifactType as ArtifactType } : {}),
      operation: entity.operation,
      linkedTo: entity.links
        .map((link) => (link.from.id === entity.id ? link.to : link.from)),
    })),
    ...(agent ? { agent } : {}),
    ...(message ? { message } : {}),
    ...(request.errorCode ? { errorCode: request.errorCode } : {}),
    ...(current ? { progress: current } : {}),
    ...(trace && options.withTrace !== false ? { trace } : {}),
    // O Hermes responde com o modelo dele: a escolha que o pedido trouxe nao vale ali e nao aparece.
    ...(request.model && request.route !== "hermes" ? { model: { ...request.model } } : {}),
  };
}
