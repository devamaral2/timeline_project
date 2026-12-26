/**
 * O roteamento de um pedido (a roteadora de entrada, spec #432), sem banco e sem dominio: a chamada ao modelo e o relogio
 * chegam por portas, injetados pelo worker. A decisao vira a atualizacao `routing.decision` da execucao no `agents.db`,
 * escrita por quem a pediu; um dado sensivel vira `SensitiveDataError`. O prefixo `fallback:` e os comandos de barra ficam
 * com quem despacha. Os comandos do caminho rapido do banco (`db-intent.ts`), preenchidos pelo modelo barato, tambem moram aqui.
 */
export const ROUTING_PACKAGE = "@repo/routing";

export type { ChoiceCompletion, ChoiceImage, ChoiceRequest, ChoiceResult, NoAnswerReason, SchemaCompletion, SchemaRequest, SchemaResult } from "./choice";
export {
  agentLabel,
  type AnsweredQuestion,
  ASK_LABEL,
  ASK_SYSTEM_PROMPT,
  PREVIOUS_REQUEST_MAX,
  ROUTER_LABEL_NAMES,
  ROUTER_LABELS,
  ROUTER_SYSTEM_PROMPT,
  ROUTING_CONFIG,
  type RouterLabel,
  routerUserText,
  SENSITIVE_LABEL,
} from "./config";
export {
  type DayWord,
  type IntentCandidate,
  intentUserText,
  localDay,
  localInstant,
  QUERY_INTENT,
  type QueryIntent,
  queryIntentSchema,
  resolveDay,
  type Weekday,
  WRITE_INTENT,
  type WriteIntent,
  writeIntentSchema,
} from "./db-intent";
export type { Clock, StructuredCompletion, StructuredRequest, StructuredResponse } from "./ports";
export {
  conversationFallback,
  decideRoute,
  forcedDecision,
  portraitOf,
  type PreviousExchange,
  type RoutingAgent,
  type RoutingAnswer,
  type RoutingDecision,
  type RoutingDeps,
  type RoutingDestination,
  type RouterQuestion,
  type RoutingInput,
  type RoutingSource,
} from "./route";
export { type RouterArtifactSpec, routerArtifacts } from "./router-artifacts";
export { type RoutingDecisionPayload, type RoutingRunUpdate, toRunUpdate } from "./run-update";
export { SensitiveDataError } from "./sensitive";
