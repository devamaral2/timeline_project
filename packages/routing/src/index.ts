/**
 * O roteamento de um pedido (o JEV de entrada, ADR 0020), sem banco e sem dominio: a chamada estruturada ao modelo e o
 * relogio chegam por portas, injetados pelo worker. A decisao vira a atualizacao `routing.decision` da execucao no
 * `agents.db`, escrita por quem a pediu. O prefixo `fallback:` e os comandos de barra ficam com quem despacha.
 */
export const ROUTING_PACKAGE = "@repo/routing";

export {
  type AskedQuestionName,
  type ChoiceQuestion,
  QUESTION_NAMES,
  type QuestionName,
  ROLE_QUESTION_NAMES,
  ROLE_QUESTIONS_SEPARATE_CALL,
  type RoleQuestionName,
  ROUTING_CONFIG,
} from "./config";
export { RoutingUnavailableError, type Clock, type StructuredCompletion, type StructuredRequest, type StructuredResponse } from "./ports";
export {
  ROLE_SYSTEM_PROMPT,
  ROUTING_SYSTEM_PROMPT,
  ROUTING_TOOL_NAME,
  ROUTING_WITH_ROLE_SYSTEM_PROMPT,
  roleResponseSchema,
  routingPrompt,
  routingResponseSchema,
  routingSystemPrompt,
  routingWithRoleResponseSchema,
  type RoutingResponse,
  type RoutingState,
} from "./prompt";
export { type AgentRole, decideRole, type RoleAnswers, type RoleDecision, type RoleSource } from "./role";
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
