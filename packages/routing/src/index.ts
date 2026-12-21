/**
 * O roteamento de um pedido (o Bonsai de entrada, ADR 0056), sem banco e sem dominio: a chamada ao Bonsai e o relogio
 * chegam por portas, injetados pelo worker. A decisao vira a atualizacao `routing.decision` da execucao no `agents.db`,
 * escrita por quem a pediu; um dado sensivel vira `SensitiveDataError`. O prefixo `fallback:` e os comandos de barra ficam
 * com quem despacha. Os comandos curtos do caminho rapido do banco (`db-intent.ts`) tambem moram aqui.
 */
export const ROUTING_PACKAGE = "@repo/routing";

export type { BonsaiCompletion, BonsaiRequest, BonsaiResponse } from "./bonsai";
export type { ChoiceCompletion, ChoiceRequest, ChoiceResult, NoAnswerReason } from "./choice";
export {
  AGENT_TOOLS,
  ROUTER_LABEL_NAMES,
  ROUTER_LABELS,
  ROUTER_SYSTEM_PROMPT,
  ROUTING_CONFIG,
  routerUserText,
  SENSITIVE_LABEL,
  type AgentTools,
  type RouterLabel,
} from "./config";
export {
  QUERY_INTENT,
  WRITE_INTENT,
  intentUserText,
  parseQueryIntent,
  parseWriteIntent,
  localDay,
  localInstant,
  resolveDay,
  type DayWord,
  type Weekday,
  type IntentCandidate,
  type QueryIntent,
  type WriteIntent,
} from "./db-intent";
export { RoutingUnavailableError, type Clock, type StructuredCompletion, type StructuredRequest, type StructuredResponse } from "./ports";
export { roleForTools, type AgentRole } from "./role";
export {
  decideRoute,
  forcedDecision,
  type RoutingAnswer,
  type RoutingDecision,
  type RoutingDeps,
  type RoutingDestination,
  type RoutingInput,
  type RoutingSource,
} from "./route";
export { toRunUpdate, type RoutingDecisionPayload, type RoutingRunUpdate } from "./run-update";
export { routerArtifacts, type RouterArtifactSpec } from "./router-artifacts";
export { findSensitivePattern, SensitiveDataError, type SensitiveKind } from "./sensitive";
