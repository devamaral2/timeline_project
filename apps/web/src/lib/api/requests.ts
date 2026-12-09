import type {
  AgentOptionDto,
  AgentOptionsDto,
  ClaudeCommandDto,
  ClaudeCommandsDto,
  ConversationSkipReviewDto,
  ModelOptionsDto,
  RequestDto,
  StartEditRequestInput,
  StartHermesRequestInput,
  StartModelRequestInput,
  StartRequestInput,
  StartRequestResponse,
  StartVoiceRequestInput,
  TaskSituation,
} from "@repo/contracts";
import { ApiRequestError, apiRequest } from "./client-request";

/** Rota que cada função desta área chama, no formato do catálogo da API. `route-coverage.test.ts` confere. */
export const requestsRoutes = {
  startRequest: "POST /api/requests",
  startEditRequest: "POST /api/requests/edit",
  sendHermesMessage: "POST /api/requests/hermes",
  sendModelMessage: "POST /api/requests/model",
  getAgentOptions: "GET /api/requests/agents",
  getModelOptions: "GET /api/requests/model/options",
  getClaudeCommands: "GET /api/requests/model/claude-code/commands",
  startVoiceRequest: "POST /api/requests/voice",
  getRequest: "GET /api/requests/{requestId}",
  listRequests: "GET /api/requests",
  cancelRequest: "POST /api/requests/{requestId}/cancel",
  setConversationReview: "PUT /api/requests/{requestId}/skip-review",
} as const;

/**
 * Aviso da mesma aba de que o cliente acabou de abrir um pedido: a gaveta de execução se relê na hora, em vez de
 * esperar a batida de 30 s. Quem abre um pedido (chat, edição, voz, Hermes, modo modelo) passa por uma destas funções.
 */
export const REQUEST_STARTED_SIGNAL = "braid:request-started";

function announceRequestStarted(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REQUEST_STARTED_SIGNAL));
}

/** O Hermes está desligado nesta API (`AI_AUTOMATION`): a rota dele responde não encontrado. */
export class HermesOffError extends Error {
  constructor() {
    super("O Hermes está desligado nesta API.");
    this.name = "HermesOffError";
  }
}

/** O modo modelo está desligado nesta API (nenhum provedor com chave): as rotas dele respondem não encontrado. */
export class ModelOffError extends Error {
  constructor() {
    super("O modo modelo está desligado nesta API.");
    this.name = "ModelOffError";
  }
}

/** Cancelar um pedido de alimento responde conflito: o alimento se apaga pelo próprio artefato. */
export class FoodCancelConflictError extends Error {
  constructor() {
    super("Este pedido calcula um alimento: apague o alimento para parar o cálculo.");
    this.name = "FoodCancelConflictError";
  }
}

/** Abre um pedido em texto (chat). Devolve só o id; acompanhe com `getRequest`. */
export async function startRequest(input: StartRequestInput): Promise<string> {
  const accepted = await apiRequest<StartRequestResponse>("POST", "/api/requests", { body: input });
  announceRequestStarted();
  return accepted.requestId;
}

/** Abre o pedido de edição da entidade que a tela de detalhe tem aberta. Devolve o id do pedido. */
export async function startEditRequest(input: StartEditRequestInput): Promise<string> {
  const accepted = await apiRequest<StartRequestResponse>("POST", "/api/requests/edit", { body: input });
  announceRequestStarted();
  return accepted.requestId;
}

/**
 * Manda uma mensagem ao Hermes. Devolve o pedido inteiro, não só o id. Com o Hermes desligado, a API responde
 * 404 antes de ler o corpo, e isso vira `HermesOffError`.
 */
export async function sendHermesMessage(input: StartHermesRequestInput): Promise<RequestDto> {
  try {
    const request = await apiRequest<RequestDto>("POST", "/api/requests/hermes", { body: input });
    announceRequestStarted();
    return request;
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === "not_found") throw new HermesOffError();
    throw error;
  }
}

/**
 * Manda uma mensagem ao modelo que o usuario escolheu (ADR 0019). Devolve o pedido inteiro, como o Hermes. Sem
 * nenhum provedor com chave, a API responde 404 antes de ler o corpo, e isso vira `ModelOffError`.
 */
export async function sendModelMessage(input: StartModelRequestInput): Promise<RequestDto> {
  try {
    const request = await apiRequest<RequestDto>("POST", "/api/requests/model", { body: input });
    announceRequestStarted();
    return request;
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === "not_found") throw new ModelOffError();
    throw error;
  }
}

/**
 * Os perfis de agente que a pessoa pode escolher (ADR 0038), com o rótulo de cada um, na ordem das telas. Os perfis só
 * do dono vêm só para o dono; sem os agentes pi neste ambiente, a lista vem vazia.
 */
export async function getAgentOptions(): Promise<AgentOptionDto[]> {
  const response = await apiRequest<AgentOptionsDto>("GET", "/api/requests/agents");
  return response.agents;
}

/** Os provedores, os modelos e a escolha padrao deste ambiente. Sem provedor com chave, `ModelOffError`. */
export async function getModelOptions(): Promise<ModelOptionsDto> {
  try {
    return await apiRequest<ModelOptionsDto>("GET", "/api/requests/model/options");
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === "not_found") throw new ModelOffError();
    throw error;
  }
}

/**
 * Os comandos `/` do Claude Code da assinatura (ADR 0037): nativos, skills e comandos de plugins que a conversa do
 * app aceita. Com o provedor desligado neste ambiente (ou sem login na assinatura), a API responde 404: lista vazia.
 */
export async function getClaudeCommands(): Promise<ClaudeCommandDto[]> {
  try {
    const response = await apiRequest<ClaudeCommandsDto>("GET", "/api/requests/model/claude-code/commands");
    return response.commands ?? [];
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === "not_found") return [];
    throw error;
  }
}

/** Abre um pedido de voz. A tarefa criada aparece em `entities` do pedido quando ele termina. */
export async function startVoiceRequest(input: StartVoiceRequestInput): Promise<string> {
  const accepted = await apiRequest<StartRequestResponse>("POST", "/api/requests/voice", { body: input });
  announceRequestStarted();
  return accepted.requestId;
}

/** Um pedido com passos, estado, entidades e resposta. */
export function getRequest(requestId: string): Promise<RequestDto> {
  return apiRequest<RequestDto>("GET", `/api/requests/${encodeURIComponent(requestId)}`);
}

/** Os pedidos do usuário, do mais novo para o mais antigo, sem o rastro. A API aceita de 1 a 50; padrão 20. */
export function listRequests(limit?: number): Promise<RequestDto[]> {
  return apiRequest<RequestDto[]>("GET", "/api/requests", { query: { limit } });
}

/**
 * Grava a escolha da conversa de chat (Revisada, Guardada ou as duas desligadas). Com o turno terminado a situação muda
 * na hora (a resposta traz a que ficou); com o turno em andamento muda só a escolha.
 */
export function setConversationReview(requestId: string, choice: TaskSituation): Promise<ConversationSkipReviewDto> {
  return apiRequest<ConversationSkipReviewDto>("PUT", `/api/requests/${encodeURIComponent(requestId)}/skip-review`, { body: { choice } });
}

/**
 * Cancela o que o agente ainda não terminou. Pedido já terminado volta como estava. Pedido de alimento responde
 * conflito, que vira `FoodCancelConflictError`.
 */
export async function cancelRequest(requestId: string): Promise<RequestDto> {
  try {
    return await apiRequest<RequestDto>("POST", `/api/requests/${encodeURIComponent(requestId)}/cancel`);
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === "conflict") throw new FoodCancelConflictError();
    throw error;
  }
}
