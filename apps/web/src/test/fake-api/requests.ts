import { CHAT_TEXT_MAX_LENGTH, findChoice, isOpenRequestStatus, machineProviderId } from "@repo/contracts";
import type { ClaudeCommandDto, FreeUsageDto, ModelEffort, ModelOptionsDto, ModelProvider, ModelSelection, PersonChatCommandDto, RequestDto, RequestTurnDto } from "@repo/contracts";
import { answerToSchema, claudeCommandsSchema, freeUsageSchema, modelOptionsSchema, modelSelectionSchema, personChatCommandsSchema, requestSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import { FAKE_PERSONAL_PROJECT } from "./projects";
import type { FakeApi, FakeArea, FakeRequest, FakeResult, FakeStore } from ".";

/**
 * Área de pedidos ao agente: abrir (texto, edição da entidade, modelo, voz), acompanhar, listar e cancelar.
 *
 * Os corpos de entrada não estão no pacote de contratos: declarados aqui, com a forma dos controllers de
 * `apps/api/src/features/start-*-request/` e de `agent-input.schemas.ts`. As respostas usam `requestSchema`.
 */

const REQUESTS = "requests";
const OWNERS = "requestOwners";
const CLIENT_MESSAGES = "clientMessages";
/** Os turnos que uma conversa já fechou quando a mensagem seguinte chegou; o último turno é o do próprio pedido. */
const PAST_TURNS = "pastTurns";
/** O que so o turno diz (quem respondeu e o que perguntou), por conversa e turno: o topo do pedido nao o repete. */
const TURN_EXTRAS = "turnExtras";
/** A rota do primeiro turno de cada conversa: ela a fixa (assistente da agenda ou modelo). */
const MODES = "conversationModes";

const requestId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const clientMessageId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const chatText = z.string().trim().min(1).max(CHAT_TEXT_MAX_LENGTH);
const editText = z.string().trim().min(1).max(4000);
const userId = z.string().min(1).max(128);

const startRequestBody = z.object({
  userId,
  text: chatText,
  context: z.object({
    screen: z.string().regex(/^[a-z0-9_-]{1,64}$/),
    entityId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  }).optional(),
  sessionId: requestId.optional(),
  clientMessageId: clientMessageId.optional(),
  model: modelSelectionSchema.optional(),
  answerTo: answerToSchema.optional(),
});

const startEditBody = z.object({
  userId,
  text: editText,
  entityType: z.enum(["task", "artifact", "food_artifact", "sleep_artifact", "training_artifact", "skill_artifact", "agent_artifact"]),
  entityId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  model: modelSelectionSchema.optional(),
});

const startModelBody = z.object({
  userId,
  text: chatText,
  sessionId: requestId.optional(),
  clientMessageId,
  model: modelSelectionSchema,
});

/** `PUT /api/requests/:requestId/skip-review`: a escolha da conversa (Revisada, Guardada ou nenhuma); a API devolve as flags, a escolha, a situação e a frase. */
const SITUATIONS = ["to_review", "reviewed", "bookmarked"] as const;
const skipReviewBody = z.union([z.object({ skipReview: z.boolean() }).strict(), z.object({ choice: z.enum(SITUATIONS) }).strict()]);
const skipReviewResult = z.object({
  skipReview: z.boolean(), bookmarked: z.boolean(), choice: z.enum(SITUATIONS), situation: z.enum(SITUATIONS).optional(), message: z.string(),
});

const startVoiceBody = z.object({
  transcript: z.string().trim().min(1).max(1000),
  clientMessageId: clientMessageId.optional(),
});

const acceptedSchema = z.object({ requestId: z.string() }).strict();
const listSchema = z.array(requestSchema);

export interface RequestsAreaOptions {
  /** Como ter ao menos uma chave de provedor na API. Padrão `off`: as rotas do modo modelo respondem 404. */
  model?: "on" | "off";
  /** O que `GET /api/requests/model/options` devolve com o modo modelo ligado. Padrão: `modelOptionsFixture()`. */
  modelOptions?: ModelOptionsDto;
  /** O que `GET /api/ai/free-usage` devolve (spec #436). Padrão: `{ status: "off" }`, o ambiente sem uso grátis. */
  freeUsage?: FreeUsageDto;
  /**
   * Os comandos `/` do Claude Code da assinatura (ADR 0037). A rota responde 404 quando `modelOptions` nao tem o
   * provedor `claude_code`. Padrão: `claudeCommandsFixture()`.
   */
  claudeCommands?: ClaudeCommandDto[];
  /** Os comandos que a pessoa pode mandar como mensagem (ADR 0106). Padrão: `chatCommandsFixture()`. */
  chatCommands?: PersonChatCommandDto[];
}

/** Um comando de cada tipo: da conversa, uma skill de um agente só, uma de dois, e um servidor MCP. */
export function chatCommandsFixture(): PersonChatCommandDto[] {
  const programmer = { id: "ag-programmer", name: "Programador", icon: "code" } as const;
  const researcher = { id: "ag-researcher", name: "Pesquisador", icon: "search" } as const;
  return [
    { name: "compact", source: "chat", label: "Resumir a conversa", description: "Libera espaço para continuar nela", argumentHint: "o que manter", agents: [] },
    { name: "tdd", source: "skill", label: "tdd", description: "Test-driven development.", argumentHint: "o pedido", agents: [programmer] },
    { name: "research", source: "skill", label: "research", description: "Pesquisa em fontes primárias.", argumentHint: "o pedido", agents: [programmer, researcher] },
    { name: "context7", source: "mcp", label: "Context7", description: "Documentação de bibliotecas.", argumentHint: "o pedido", agents: [programmer] },
  ];
}

/** Uns comandos do Claude Code: dois nativos, uma skill e um comando de plugin. */
export function claudeCommandsFixture(): ClaudeCommandDto[] {
  return [
    { name: "context", description: "Visualize current context usage", argumentHint: "", source: "builtin" },
    { name: "compact", description: "Clear conversation history but keep a summary", argumentHint: "<instructions>", source: "builtin" },
    { name: "review", description: "Review a pull request", argumentHint: "[pr-number]", source: "custom" },
    { name: "engineering:code-review", description: "Review code changes", argumentHint: "", source: "custom" },
  ];
}

/** Um provedor ligado, de onde as opções falsas saem: os modelos dele e o padrão. */
export interface FakeProvider {
  id: ModelProvider;
  name: string;
  models: { id: string; name: string }[];
  defaultModel: string;
}

/** O provedor da assinatura do Claude, como a API o oferece quando o `claude` desta maquina tem login. */
export const CLAUDE_CODE_PROVIDER: FakeProvider = {
  id: "claude_code",
  name: "Claude (local)",
  models: [
    { id: "default", name: "Padrão do Claude Code" },
    { id: "haiku", name: "Haiku" },
  ],
  defaultModel: "default",
};

/** O modelo do uso grátis (spec #436), como a API o publica quando o ambiente o tem. */
export const FREE_MODEL_FIXTURE = "~deepseek/deepseek-flash-latest";

/**
 * As opções como a API as monta para estes provedores: aqui cada provedor é um grupo, e cada modelo dele tem os níveis de
 * `efforts`. O agrupamento de verdade é da API; o que a tela lê daqui é o que se pode escolher em cada modelo.
 */
export function companiesOf(providers: readonly FakeProvider[], efforts: readonly ModelEffort[] = ["low", "medium", "high", "max"]): ModelOptionsDto["companies"] {
  return providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    models: provider.models.map((model) => ({
      id: `${provider.id}/${model.id}`,
      name: model.name,
      connections: [{
        provider: provider.id, name: provider.name, model: model.id, efforts: [...efforts], fast: false, ultracode: false,
        ...(provider.id === "openrouter" ? { noDataCollection: true as const } : {}),
        ...(model.id === provider.defaultModel ? { providerDefault: true as const } : {}),
      }],
    })),
  }));
}

/**
 * As opções de quem só tem o uso grátis, sem chave nenhuma: o modelo grátis é o único provedor e o padrão, com `used` pedidos
 * gastos de `limit`.
 */
export function freeOptionsFixture({ used = 0, limit = 10, admin = false }: { used?: number; limit?: number; admin?: boolean } = {}): ModelOptionsDto {
  const providers = [{ id: "free", name: "Grátis", defaultModel: FREE_MODEL_FIXTURE, models: [{ id: FREE_MODEL_FIXTURE, name: "DeepSeek Flash Latest" }] }];
  return {
    // O grupo é o da empresa que fez o modelo; a aba "Grátis" sai da conexão.
    companies: companiesOf(providers).map((company) => ({ ...company, id: "deepseek", name: "DeepSeek" })),
    default: { provider: "free", model: FREE_MODEL_FIXTURE, effort: "medium" },
    free: admin ? { status: "unlimited", model: FREE_MODEL_FIXTURE } : { status: "limited", model: FREE_MODEL_FIXTURE, used, limit, remaining: Math.max(0, limit - used) },
  };
}

/** O provedor de um computador da pessoa nas opções (ADR 0107): o id é `machine-<uuid do computador>` (o de `machineFixture`). */
export const MACHINE_PROVIDER_FIXTURE = machineProviderId("00000000-0000-4000-8000-000000000001");

/** O modelo pronto de um computador ligado, como a API o junta às opções: uma conexão comum, com o nome do computador. */
export function machineCompanyFixture(computer = "mesa-linux"): ModelOptionsDto["companies"][number] {
  return {
    id: "prism-ml",
    name: "PrismML",
    models: [{
      id: "prism-ml/bonsai-2-9b",
      name: "Bonsai 2 9B",
      connections: [{ provider: MACHINE_PROVIDER_FIXTURE, name: computer, model: "bonsai-2-9b", efforts: ["none", "medium"], fast: false, ultracode: false }],
    }],
  };
}

/** Os três provedores ligados das opções falsas. */
export const PROVIDERS_FIXTURE: readonly FakeProvider[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    models: [
      { id: "claude-opus-5-5", name: "Opus 5.5" },
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
    ],
    defaultModel: "claude-sonnet-5-5",
  },
  {
    id: "openai",
    name: "OpenAI",
    models: [
      { id: "gpt-6.2-sol", name: "GPT 6.2 Sol" },
      { id: "gpt-6.2-mini", name: "GPT 6.2 Mini" },
    ],
    defaultModel: "gpt-6.2-sol",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    models: [{ id: "google/gemini-4-neon", name: "Gemini 4 Neon" }],
    defaultModel: "google/gemini-4-neon",
  },
];

/** As opções do modo modelo para semear a API falsa: três provedores (ou os de `providers`), o padrão no Anthropic. */
export function modelOptionsFixture(
  { providers = PROVIDERS_FIXTURE, ...overrides }: Partial<ModelOptionsDto> & { providers?: readonly FakeProvider[] } = {},
): ModelOptionsDto {
  return { companies: companiesOf(providers), default: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" }, ...overrides };
}

export function requestsArea(options: RequestsAreaOptions = {}): FakeArea {
  const modelOn = options.model === "on";
  const modelOptions = options.modelOptions ?? modelOptionsFixture();
  const claudeCommands = options.claudeCommands ?? claudeCommandsFixture();
  const claudeCodeOn = modelOn && findChoice(modelOptions.companies, { provider: "claude_code", model: "default" }) !== undefined;
  // O que a escolha de um pedido pode ser: com o modo modelo desligado, nenhum provedor tem chave.
  const offered = modelOn ? modelOptions : undefined;
  return {
    name: "pedidos",
    routes: [
      { method: "POST", path: "/api/requests", input: startRequestBody, output: acceptedSchema, handle: startText(offered) },
      { method: "POST", path: "/api/requests/edit", input: startEditBody, output: acceptedSchema, handle: startEdit(offered) },
      // O modo modelo (ADR 0019): sem nenhum provedor com chave, as duas rotas respondem 404.
      modelOn
        ? { method: "POST", path: "/api/requests/model", input: startModelBody, output: requestSchema, handle: startModel(modelOptions) }
        : { method: "POST", path: "/api/requests/model", handle: () => ({ status: 404 }) },
      modelOn
        ? { method: "GET", path: "/api/requests/model/options", output: modelOptionsSchema, handle: () => ({ status: 200, body: modelOptions }) }
        : { method: "GET", path: "/api/requests/model/options", handle: () => ({ status: 404 }) },
      claudeCodeOn
        ? { method: "GET", path: "/api/requests/model/claude-code/commands", output: claudeCommandsSchema, handle: () => ({ status: 200, body: { commands: claudeCommands } }) }
        : { method: "GET", path: "/api/requests/model/claude-code/commands", handle: () => ({ status: 404 }) },
      // Antes de `/api/requests/:requestId`, que também casaria.
      { method: "GET", path: "/api/requests/commands", output: personChatCommandsSchema, handle: () => ({ status: 200, body: { commands: options.chatCommands ?? chatCommandsFixture() } }) },
      { method: "GET", path: "/api/ai/free-usage", output: freeUsageSchema, handle: () => ({ status: 200, body: options.freeUsage ?? { status: "off" } }) },
      { method: "POST", path: "/api/requests/voice", input: startVoiceBody, output: acceptedSchema, handle: startVoice },
      { method: "GET", path: "/api/requests", output: listSchema, handle: list },
      { method: "GET", path: "/api/requests/:requestId", output: requestSchema, handle: read },
      { method: "POST", path: "/api/requests/:requestId/cancel", output: requestSchema, handle: cancel },
      { method: "PUT", path: "/api/requests/:requestId/skip-review", input: skipReviewBody, output: skipReviewResult, handle: setSkipReview },
    ],
  };
}

/**
 * Um pedido válido do contrato para semear a API falsa. Só o que o teste diz; o resto vem preenchido, como em
 * `taskFixture`. Para avançá-lo depois, use `advanceRequest`.
 */
export function requestFixture(overrides: Partial<RequestDto> & { id: string }): RequestDto {
  return requestSchema.parse({
    kind: "request",
    route: "steps",
    status: "queued",
    title: "Pedido",
    project: FAKE_PERSONAL_PROJECT,
    createdAt: "2026-11-14T09:41:00-03:00",
    updatedAt: "2026-11-14T09:41:00-03:00",
    steps: [],
    entities: [],
    ...overrides,
  }) as RequestDto;
}

/**
 * Avança um pedido entre duas leituras, como o agente faria: o teste escreve o estado (fila, executando, feito,
 * falhou), os passos, as entidades e a resposta. O resultado passa pelo esquema do contrato.
 */
export function advanceRequest(api: FakeApi, id: string, change: Partial<RequestDto>): RequestDto {
  const table = requests(api.store);
  const current = table.get(id);
  if (!current) throw new Error(`Pedido ${id} não existe na API falsa.`);
  const next = requestSchema.parse({ ...current, updatedAt: new Date().toISOString(), ...change }) as RequestDto;
  table.set(id, next);
  return next;
}

function requests(store: FakeStore) {
  return store.table<RequestDto>(REQUESTS);
}

function owners(store: FakeStore) {
  return store.table<string>(OWNERS);
}

function pastTurns(store: FakeStore) {
  return store.table<RequestTurnDto[]>(PAST_TURNS);
}

/** O que o turno diz alem do topo do pedido: o agente, quem respondeu e, na pergunta do Roteador, as opcoes. */
export type TurnExtras = Pick<RequestTurnDto, "agent" | "answeredBy" | "options">;

function turnExtras(store: FakeStore) {
  return store.table<TurnExtras>(TURN_EXTRAS);
}

/**
 * Como `advanceRequest`, para o ultimo turno de uma conversa: o que o worker escreve dele, com o agente, quem respondeu e a
 * pergunta do Roteador (`options`, com a pergunta em `message` e o status `waiting`).
 */
export function advanceTurn(api: FakeApi, id: string, change: Partial<RequestDto> & TurnExtras): RequestDto {
  const { agent, answeredBy, ...request } = change;
  const next = advanceRequest(api, id, request);
  turnExtras(api.store).set(`${id}:${next.turnId ?? next.id}`, {
    ...(agent ? { agent } : {}),
    ...(answeredBy ? { answeredBy } : {}),
    ...(change.options ? { options: change.options } : {}),
  });
  return next;
}

/** O turno que o topo da conversa descreve agora: o pedido sem a identidade da tarefa. */
function currentTurn(request: RequestDto, store: FakeStore): RequestTurnDto {
  return {
    ...turnExtras(store).get(`${request.id}:${request.turnId ?? request.id}`),
    id: request.turnId ?? request.id,
    runId: `run-${request.turnId ?? request.id}`,
    route: request.route,
    status: request.status,
    text: request.text ?? "",
    createdAt: request.updatedAt,
    ...(isOpenRequestStatus(request.status) ? {} : { finishedAt: request.updatedAt }),
    steps: request.steps,
    entities: request.entities,
    ...(request.message ? { message: request.message } : {}),
    ...(request.errorCode ? { errorCode: request.errorCode } : {}),
    ...(request.progress ? { progress: request.progress } : {}),
    ...(request.trace ? { trace: request.trace } : {}),
  };
}

function modes(store: FakeStore) {
  return store.table<RequestDto["route"]>(MODES);
}

function clientMessages(store: FakeStore) {
  return store.table<string>(CLIENT_MESSAGES);
}

/** `01…` com a forma de ULID: 26 caracteres de Crockford, ordenados pela criação. */
function newRequestId(store: FakeStore): string {
  const n = Number(store.nextId("request").slice("request-".length));
  return `R${String(n).padStart(25, "0")}`;
}

/** Primeira linha do texto, com no máximo 80 caracteres (o último é `…`). */
function titleOf(value: string): string {
  const line = value.split("\n")[0]?.trim() ?? "";
  return line.length <= 80 ? line : `${line.slice(0, 79)}…`;
}

/** Reenviar o mesmo `clientMessageId` do mesmo usuário devolve o pedido já aceito. */
function replayed(store: FakeStore, owner: string, clientMessage: string | undefined): string | undefined {
  if (clientMessage === undefined) return undefined;
  return clientMessages(store).get(`${owner}\u0000${clientMessage}`);
}

/** `sessionId` tem de ser o primeiro pedido da sessão e do mesmo usuário. */
function sessionFault(store: FakeStore, owner: string, sessionId: string | undefined): FakeResult | undefined {
  if (sessionId === undefined) return undefined;
  const first = requests(store).get(sessionId);
  if (!first || owners(store).get(sessionId) !== owner) return { status: 404 };
  if (first.sessionId !== undefined) return { status: 400 };
  return undefined;
}

function accept(
  store: FakeStore,
  fields: {
    owner: string; route: RequestDto["route"]; text?: string; sessionId?: string; clientMessageId?: string; model?: ModelSelection;
    kind?: RequestDto["kind"]; turnId?: string;
  },
): RequestDto {
  const id = newRequestId(store);
  const now = new Date().toISOString();
  const request = requestSchema.parse({
    id,
    kind: fields.kind ?? "request",
    route: fields.route,
    status: "queued",
    title: titleOf(fields.text ?? ""),
    project: FAKE_PERSONAL_PROJECT,
    sessionId: fields.sessionId,
    createdAt: now,
    updatedAt: now,
    text: fields.text,
    steps: [],
    entities: [],
    model: fields.model,
    turnId: fields.turnId,
    // A conversa nasce com "Pular revisão" ligada.
    ...(fields.kind === "chat" ? { skipReview: true, bookmarked: false } : {}),
  }) as RequestDto;
  requests(store).set(id, request);
  owners(store).set(id, fields.owner);
  if (fields.clientMessageId !== undefined) {
    clientMessages(store).set(`${fields.owner}\u0000${fields.clientMessageId}`, id);
  }
  return request;
}

/** A escolha de um pedido vale aqui: o provedor tem chave e o modelo esta na lista dele. Sem escolha, sempre vale. */
function offers(options: ModelOptionsDto | undefined, model: ModelSelection | undefined): boolean {
  if (!model) return true;
  return options !== undefined && findChoice(options.companies, model) !== undefined;
}

/** O pedido em texto: com a escolha do campo, ela fica no pedido; provedor sem chave ou modelo fora da lista é 400. */
function startText(options: ModelOptionsDto | undefined) {
  return (request: FakeRequest, store: FakeStore): FakeResult => {
    const body = request.body as z.infer<typeof startRequestBody>;
    if (!offers(options, body.model)) return { status: 400 };
    const again = replayed(store, body.userId, body.clientMessageId);
    if (again) return { status: 202, body: { requestId: again } };
    const fault = sessionFault(store, body.userId, body.sessionId);
    if (fault) return fault;
    if (!body.answerTo) return openTurn(store, { ...body, route: "steps" });
    // A opcao tocada: o texto e o dela; pergunta de outra conversa e 404, a que ja teve resposta e 409.
    const conversation = body.sessionId ? requests(store).get(body.sessionId) : undefined;
    const turns = conversation ? (conversation.turns ?? [...(pastTurns(store).get(conversation.id) ?? []), currentTurn(conversation, store)]) : [];
    const asked = turns.find((turn) => turn.runId === body.answerTo?.runId);
    const option = asked?.options?.find((candidate) => candidate.id === body.answerTo?.optionId);
    if (!conversation || !option) return { status: 404 };
    // Como a API: a pergunta espera resposta, ou todo turno depois dela terminou sem uma.
    const later = turns.slice(turns.indexOf(asked as RequestTurnDto) + 1);
    const open = later.length === 0
      ? conversation.status === "waiting"
      : later.every((turn) => ["failed", "cancelled", "interrupted"].includes(turn.status));
    if (!open) return { status: 409 };
    // Como a API: a mensagem do chat é um turno da conversa, uma tarefa `chat`.
    return openTurn(store, { ...body, text: option.text, route: "steps" });
  };
}

/**
 * A mensagem do chat: com o id de uma conversa da mesma rota, mais um turno dela (o mesmo id na resposta; o modelo e o
 * de quem a abriu); com qualquer outra sessão, ou com a de outra rota, nasce uma conversa nova.
 */
function openTurn(
  store: FakeStore,
  body: { userId: string; text: string; sessionId?: string | undefined; clientMessageId?: string | undefined; model?: ModelSelection | undefined; route: "steps" | "model" },
): FakeResult {
  const turnId = body.clientMessageId ?? newRequestId(store);
  const conversation = body.sessionId ? requests(store).get(body.sessionId) : undefined;
  if (conversation?.kind === "chat" && (modes(store).get(conversation.id) ?? "steps") === body.route) {
    const closed = currentTurn(conversation, store);
    // Quem responde fecha a pergunta que esperava (ADR 0046). Uma conversa semeada com `turns` segue com os dela.
    const turns = conversation.turns;
    pastTurns(store).set(conversation.id, [
      ...(turns ? turns.slice(0, -1) : (pastTurns(store).get(conversation.id) ?? [])),
      { ...(turns?.at(-1) ?? closed), ...(closed.status === "waiting" ? { status: "completed" as const } : {}) },
    ]);
    const {
      message: _message, errorCode: _errorCode, situation: _situation, progress: _progress, trace: _trace, options: _options, turns: _turns, model: previousModel, ...kept
    } = conversation;
    const model = body.model ?? previousModel;
    requests(store).set(conversation.id, requestSchema.parse({
      ...kept, ...(model ? { model } : {}), status: "queued", route: body.route, text: body.text, turnId, steps: [], entities: [], updatedAt: new Date().toISOString(),
    }) as RequestDto);
    if (body.clientMessageId !== undefined) clientMessages(store).set(`${body.userId}\u0000${body.clientMessageId}`, conversation.id);
    return { status: 202, body: { requestId: conversation.id } };
  }
  const created = accept(store, {
    owner: body.userId, route: body.route, text: body.text, clientMessageId: body.clientMessageId, model: body.model, kind: "chat", turnId,
  });
  modes(store).set(created.id, body.route);
  return { status: 202, body: { requestId: created.id } };
}

function startEdit(options: ModelOptionsDto | undefined) {
  return (request: FakeRequest, store: FakeStore): FakeResult => {
    const body = request.body as z.infer<typeof startEditBody>;
    if (!offers(options, body.model)) return { status: 400 };
    const created = accept(store, { owner: body.userId, route: "steps", text: body.text, model: body.model });
    return { status: 202, body: { requestId: created.id } };
  };
}

/** A mensagem ao modelo: o texto, a sessão e a escolha; provedor sem chave ou modelo fora da lista é 400. */
function startModel(options: ModelOptionsDto) {
  return (request: FakeRequest, store: FakeStore): FakeResult => {
    const body = request.body as z.infer<typeof startModelBody>;
    if (!offers(options, body.model)) return { status: 400 };
    const again = replayed(store, body.userId, body.clientMessageId);
    if (again) return { status: 202, body: requests(store).get(again) };
    const fault = sessionFault(store, body.userId, body.sessionId);
    if (fault) return fault;
    const turn = openTurn(store, { ...body, route: "model" });
    return { status: 202, body: requests(store).get((turn.body as { requestId: string }).requestId) };
  };
}

function startVoice(request: FakeRequest, store: FakeStore): FakeResult {
  const body = request.body as z.infer<typeof startVoiceBody>;
  // A voz não traz `userId`: o gateway identifica quem fala, e a API falsa não tem sessão. Todos compartilham a chave "".
  const again = replayed(store, "", body.clientMessageId);
  if (again) return { status: 202, body: { requestId: again } };
  const created = accept(store, { owner: "", route: "voice", text: body.transcript, clientMessageId: body.clientMessageId });
  return { status: 202, body: { requestId: created.id } };
}

function list(request: FakeRequest, store: FakeStore): FakeResult {
  const raw = request.query.get("limit");
  const limit = raw === null ? 20 : Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) return { status: 400 };
  // Lista sem `trace`, como a API; do mais novo para o mais antigo. A tarefa agendada e as execuções ficam de fora.
  const items = [...requests(store).values()]
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, limit)
    .map((item) => ({ ...item, trace: undefined }));
  return { status: 200, body: items };
}

function read(request: FakeRequest, store: FakeStore): FakeResult {
  const found = requests(store).get(request.params.requestId ?? "");
  if (!found) return { status: 404 };
  // Uma conversa traz os turnos que fechou e o de agora; a lista (`list`) não traz turnos. Uma conversa semeada com
  // `turns` (testes de tela) responde com eles.
  if (found.kind === "chat") return { status: 200, body: { ...found, turns: found.turns ?? [...(pastTurns(store).get(found.id) ?? []), currentTurn(found, store)] } };
  return { status: 200, body: found };
}

/** Só a conversa. Com o turno terminado a situação é a escolha, na hora; com o turno em andamento muda só a escolha. */
function setSkipReview(request: FakeRequest, store: FakeStore): FakeResult {
  const current = requests(store).get(request.params.requestId ?? "");
  if (current?.kind !== "chat") return { status: 404 };
  const body = request.body as z.infer<typeof skipReviewBody>;
  const choice = "choice" in body ? body.choice : body.skipReview ? "reviewed" : "to_review";
  const situation = !isOpenRequestStatus(current.status) ? choice : current.situation;
  const skipReview = choice === "reviewed";
  const bookmarked = choice === "bookmarked";
  const next = requestSchema.parse({ ...current, skipReview, bookmarked, ...(situation ? { situation } : {}), updatedAt: new Date().toISOString() }) as RequestDto;
  requests(store).set(current.id, next);
  const messages = {
    reviewed: "A conversa está revisada: cada turno concluído termina revisado.",
    bookmarked: "A conversa está guardada: cada turno termina guardado.",
    to_review: "A conversa está para revisão: Revisada e Guardada ficaram desligadas.",
  };
  return {
    status: 200,
    body: { skipReview, bookmarked, choice, ...(next.situation ? { situation: next.situation } : {}), message: messages[choice] },
  };
}

function cancel(request: FakeRequest, store: FakeStore): FakeResult {
  const id = request.params.requestId ?? "";
  const current = requests(store).get(id);
  if (!current) return { status: 404 };
  // Pedido de alimento se apaga pelo artefato: o cálculo não para por aqui.
  if (current.route === "food") return { status: 409 };
  if (!isOpenRequestStatus(current.status)) return { status: 200, body: current };
  const cancelled = requestSchema.parse({
    ...current,
    status: "cancelled",
    // Como a API: só o turno que termina bem pula a revisão; cancelar deixa para revisar, com a opção ligada ou não. A
    // execução agendada não tem situação.
    ...(current.kind === "cron_run" ? {} : { situation: "to_review" }),
    errorCode: "cancelled",
    updatedAt: new Date().toISOString(),
  }) as RequestDto;
  requests(store).set(id, cancelled);
  return { status: 200, body: cancelled };
}
