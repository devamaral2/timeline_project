/**
 * A leitura compativel da API de pedidos (`/api/requests*`) sobre o `agents.db` (spec #346, #352): `RequestDto` e
 * `RequestTurnDto` a partir de conversas e execucoes de agente. Sem Nest, sem rotas: S20, S21 e S22a a usam.
 */
export { AgentsStoreRequestSource, toCompatUpdate } from "./agents-store-request-source";
export { getRequestDualRead, listRequestsDualRead, mergeNewestFirst, type LegacyRequestReader } from "./dual-read";
export { newestFirst } from "./ordering";
export type {
  CompatAgent, CompatConversation, CompatRun, CompatUpdate, EntityDescription, EntityRef, RequestAppData, RequestSource,
} from "./ports";
export {
  DEFAULT_REQUEST_LIST_LIMIT, MAX_REQUEST_LIST_LIMIT, RequestReadModel, requestTitleOf, type RequestLookup,
} from "./request-read-model";
export { isRequestRunKind, readMeta, shapeOf, type ConversationMeta, type RequestShape } from "./request-shape";
export { isFinalRequestStatus, isOpenRequestStatus, requestStatusOf } from "./status-map";
export { CANCELLING_PROGRESS } from "./texts";
