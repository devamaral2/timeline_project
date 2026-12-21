/**
 * O roteamento de um pedido (a roteadora de entrada, spec #432), sem banco e sem dominio: a chamada ao modelo e o relogio
 * chegam por portas, injetados pelo worker. A decisao vira a atualizacao `routing.decision` da execucao no `agents.db`,
 * escrita por quem a pediu; um dado sensivel vira `SensitiveDataError`. O prefixo `fallback:` e os comandos de barra ficam
 * com quem despacha. Os comandos do caminho rapido do banco (`db-intent.ts`), preenchidos pelo modelo barato, tambem moram aqui.
 */
export const ROUTING_PACKAGE = "@repo/routing";

export type { ChoiceCompletion, ChoiceRequest, ChoiceResult, NoAnswerReason, SchemaCompletion, SchemaRequest, SchemaResult } from "./choice";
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
  queryIntentSchema,
  writeIntentSchema,
  localDay,
  localInstant,
  resolveDay,
  type DayWord,
  type Weekday,
  type IntentCandidate,
  type QueryIntent,
  type WriteIntent,
} from "./db-intent";
export { type Clock, type StructuredCompletion, type StructuredRequest, type StructuredResponse } from "./ports";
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
export { SensitiveDataError } from "./sensitive";
