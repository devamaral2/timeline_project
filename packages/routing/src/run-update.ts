import type { AgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { RoutingDecision } from "./route";

export type RoutingDecisionPayload = AgentRunUpdateData<"routing.decision">;

/** Uma atualizacao pronta para o log da execucao: o worker a acrescenta ao log da execucao do `AgentsStore`, com o `type` e o `payload`. */
export interface RoutingRunUpdate {
  type: "routing.decision";
  payload: RoutingDecisionPayload;
}

/**
 * A decisao como a atualizacao `routing.decision` do contrato (`@repo/contracts/agent-runs`). So monta o dado: quem
 * chama (o worker, que detem a execucao) a grava no `agents.db`.
 */
export function toRunUpdate(decision: RoutingDecision): RoutingRunUpdate {
  const answers: RoutingDecisionPayload["answers"] = {};
  for (const [name, answer] of Object.entries(decision.answers)) {
    if (answer) answers[name] = { choice: answer.choice, confidence: answer.confidence, probability: answer.probability };
  }
  return {
    type: "routing.decision",
    payload: {
      destination: decision.destination,
      confidence: decision.confidence,
      answers,
      latencyMs: decision.latencyMs,
      model: decision.model,
      source: decision.source,
      ...(decision.reason === undefined ? {} : { reason: decision.reason }),
      ...(decision.role === undefined ? {} : { role: decision.role }),
      ...(decision.roleSource === undefined ? {} : { roleSource: decision.roleSource }),
      ...(decision.label === undefined ? {} : { label: decision.label }),
      ...(decision.agent === undefined ? {} : { agent: decision.agent }),
      ...(decision.question === undefined ? {} : { question: decision.question }),
      ...(decision.replyTo === undefined ? {} : { replyTo: decision.replyTo }),
    },
  };
}
