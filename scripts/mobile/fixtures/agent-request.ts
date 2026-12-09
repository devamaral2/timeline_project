/**
 * Fixtures do detalhe da tarefa de agente: as respostas de `GET /api/requests/{id}` validadas pelo `requestSchema` do
 * contrato e as saídas das funções do web que o detalhe usa (`isOpenRequest`, `stepProgress`, `runningStepLabel`,
 * `entryText`, `entityOperationLabel`, `entityKindLabel`, `agentFailureText`, `KIND_NAMES`).
 */
import { readFileSync } from "node:fs";
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { agentLabel, agentLabelsOf } from "../../../apps/web/src/lib/agent-chat/agent-label";
import { agentFailureText } from "../../../apps/web/src/lib/agent-chat/use-agent-chat";
import {
  entityKindLabel,
  entityOperationLabel,
  entryText,
  isOpenRequest,
  runningStepLabel,
  stepProgress,
} from "../../../apps/web/src/lib/tasks/agent-request-model";
import { chatConversationOf, modelsOf, momentOfDay } from "../../../apps/web/src/lib/tasks/chat-conversation";
import { LOCAL_READ_ONLY_TEXT, LOCAL_ROUTE_NAME } from "../../../apps/web/src/lib/tasks/local-chat";
import { taskDetailFixtures } from "./task-detail";
import { AGENT_SKILLS_PROJECT, PERSONAL_PROJECT } from "./project";

type RequestInput = Record<string, unknown> & { id: string };

/** Cada perfil, o turno antigo da rota hermes (com e sem perfil), um perfil desconhecido, o agente interno de um passo e nenhum. */
const AGENT_LABEL_CASES: { agent?: string; route?: "steps" | "hermes" | "model" }[] = [
  { agent: "entidades", route: "steps" },
  { agent: "refeicoes", route: "steps" },
  { agent: "email", route: "steps" },
  { agent: "whatsapp", route: "steps" },
  { agent: "geral", route: "hermes" },
  { route: "hermes" },
  { agent: "agente-novo" },
  { agent: "task-create" },
  { route: "model" },
  {},
];

function request(input: RequestInput) {
  return requestSchema.parse({
    kind: "search_request",
    route: "steps",
    status: "running",
    title: "Buscar passagens",
    project: PERSONAL_PROJECT,
    createdAt: "2026-09-14T14:48:00.000Z",
    updatedAt: "2026-09-14T14:52:00.000Z",
    steps: [],
    entities: [],
    ...input,
  });
}

const steps = [
  { id: "s1", agent: "router", label: "Entender o pedido", status: "completed" },
  { id: "s2", agent: "search", label: "Buscar voos", status: "running" },
  { id: "s3", agent: "writer", label: "Montar o resumo", status: "queued" },
];

const entries = [
  { id: "e1", kind: "request", label: "Pedido", summary: "Buscar passagens para sexta", status: "done", startedAt: "2026-09-14T14:48:05.000Z" },
  { id: "e2", kind: "routing", label: "Escolheu os agentes", source: "router", status: "done", startedAt: "2026-09-14T14:48:09.000Z" },
  { id: "e3", kind: "tool", label: "Executou um comando", source: "search.flights", summary: "voos GRU-SDU sexta", status: "running" },
];

const entities = [
  { kind: "task", id: "task-1", name: "Reunião de planejamento", operation: "create", linkedTo: [] },
  { kind: "artifact", id: "art-1", name: "Lista de voos", artifactType: "text", operation: "create", linkedTo: [] },
  { kind: "artifact", id: "art-2", name: "Café da manhã", artifactType: "food", operation: "update", linkedTo: [] },
  { kind: "artifact", id: "art-3", name: "Rascunho antigo", artifactType: "sleep", operation: "delete", linkedTo: [] },
  { kind: "artifact", id: "art-4", name: "Nota solta", operation: "update", linkedTo: [] },
];

const running = request({
  id: "task-agent",
  project: AGENT_SKILLS_PROJECT,
  sessionId: "req-first",
  text: "Buscar passagens para sexta",
  steps,
  entities,
  progress: "Buscando voos…",
  trace: { route: "steps", status: "running", fields: [], entries },
});

const done = request({
  ...running,
  status: "completed",
  updatedAt: "2026-09-14T14:58:00.000Z",
  steps: steps.map((step) => ({ ...step, status: "completed" })),
  progress: undefined,
  trace: { route: "steps", status: "done", fields: [], entries: [...entries.map((entry) => ({ ...entry, status: "done" })), { id: "e4", kind: "answer", label: "Resposta", summary: "Achei três voos.", status: "done", startedAt: "2026-09-14T14:57:50.000Z" }] },
});

const first = request({ id: "req-first", status: "completed", title: "Planejar a viagem", createdAt: "2026-09-13T12:00:00.000Z", updatedAt: "2026-09-13T12:05:00.000Z" });
const follow = request({ id: "req-new", sessionId: "req-first", title: "Só voos diretos", createdAt: "2026-09-14T15:01:00.000Z", progress: "Filtrando os voos…" });

/** A conversa do assistente (tarefa `chat`): o topo espelha o último turno e `turns` traz todos, em ordem. */
const conversation = request({
  id: "chat-1",
  kind: "chat",
  status: "queued",
  title: "Treinos da semana",
  text: "e o de quinta?",
  turnId: "m2",
  skipReview: true,
  steps: [],
  entities: [],
  turns: [
    {
      id: "m1", route: "hermes", status: "completed", text: "monte meus treinos da semana", createdAt: "2026-09-14T14:48:00.000Z",
      finishedAt: "2026-09-14T14:49:00.000Z", steps: [], entities: [], message: "Segunda: força. Quarta: corrida.",
    },
    { id: "m2", route: "steps", status: "queued", text: "e o de quinta?", createdAt: "2026-09-14T15:00:00.000Z", steps: [], entities: [] },
  ],
});

/** A conversa terminada com "Pular revisão" ligada (a opção nasce ligada): os dois turnos fechados, o topo no último e a situação `reviewed`. */
const conversationDone = request({
  ...conversation,
  status: "completed",
  situation: "reviewed",
  updatedAt: "2026-09-14T15:04:00.000Z",
  turns: [
    { ...conversation.turns?.[0], answeredBy: { provider: "openrouter" } },
    { id: "m2", route: "steps", status: "completed", text: "e o de quinta?", createdAt: "2026-09-14T15:00:00.000Z", finishedAt: "2026-09-14T15:04:00.000Z", steps: [], entities: [], answeredBy: { provider: "anthropic", model: "claude-sonnet-5-5" } },
  ],
});

/** Uma conversa com varios provedores e modelos: pares repetidos, o mesmo modelo por outro provedor e um turno sem modelo. */
const conversationMixed = request({
  ...conversationDone,
  turns: [
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash" },
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    undefined,
    { provider: "openrouter", model: "claude-sonnet-5-5" },
    { provider: "openrouter" },
    // O mesmo provedor e modelo com o Hermes e sem ele sao duas linhas.
    { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash", hermes: true },
    { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash", hermes: true },
    { provider: "openrouter", hermes: true },
  ].map((answeredBy, index) => ({
    id: `x${index}`, route: "steps", status: "completed", text: "mensagem", createdAt: "2026-09-14T15:00:00.000Z", finishedAt: "2026-09-14T15:04:00.000Z", steps: [], entities: [],
    ...(answeredBy ? { answeredBy } : {}),
  })),
});

/** O segundo turno rodando, com o passo em curso que o detalhe mostra na prévia. */
const conversationRunning = request({ ...conversation, status: "running", progress: "Editando a tarefa de quinta" });

/** A conversa com o Hermes: um turno só, na rota dele. */
const conversationHermes = request({
  id: "chat-hermes",
  kind: "chat",
  route: "hermes",
  status: "completed",
  situation: "reviewed",
  title: "Ideias para o fim de semana",
  text: "o que fazer no sábado?",
  turnId: "h1",
  skipReview: true,
  turns: [
    { id: "h1", route: "hermes", status: "completed", text: "o que fazer no sábado?", createdAt: "2026-09-14T14:48:00.000Z", finishedAt: "2026-09-14T14:49:00.000Z", steps: [], entities: [], message: "Uma trilha curta." },
  ],
});

/** Um turno fechado de uma conversa aberta no chat: [index] dá o id e a hora, [route] a rota em que ele rodou. */
function openTurn(index: number, text: string, message: string, route = "steps") {
  const minute = String(48 + index * 5).padStart(2, "0");
  return {
    id: `t${index}`, route, status: "completed", text, createdAt: `2026-09-14T14:${minute}:00.000Z`, finishedAt: `2026-09-14T14:${minute}:40.000Z`,
    steps: [], entities: [], message,
    trace: { route, status: "done", fields: [], entries: [{ id: `e${index}`, kind: "request", label: "Pedido", summary: text, status: "done", startedAt: `2026-09-14T14:${minute}:05.000Z` }] },
  };
}

/** Cada conversa que o chat abre pelo detalhe (spec 135, ticket 133): o topo espelha o último turno. */
function openConversation(overrides: Record<string, unknown> & { turns: ReturnType<typeof openTurn>[] }) {
  const last = overrides.turns[overrides.turns.length - 1];
  return request({
    id: "chat-1", kind: "chat", title: "Treinos da semana", status: last?.status, text: last?.text, turnId: last?.id, message: last?.message,
    route: last?.route, ...overrides,
  });
}

const openSteps = [openTurn(1, "monte meus treinos da semana", "Criei os três treinos."), openTurn(2, "passe o de quinta para sexta", "Pronto: foi para sexta.")];
const openModel = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" };

/** Conversas sem `turns` (a API de 123 antes do contrato, ou um pedido antigo) valem um turno: o próprio pedido. */
const conversationBare = request({ id: "chat-bare", kind: "chat", status: "completed", title: "Sem turnos", text: "oi", turnId: "b1" });
const conversationBareOpen = request({ id: "chat-bare-open", kind: "chat", status: "running", title: "Sem turnos", text: undefined, progress: "Lendo a agenda" });

/** Uma conversa atendida por perfis (spec 321): o turno antigo da rota hermes, dois perfis (um deles repetido) e um turno de modelo, sem agente. */
const conversationProfiled = request({
  id: "chat-profiled",
  kind: "chat",
  status: "completed",
  situation: "reviewed",
  title: "Almoço e treinos",
  text: "e o treino de hoje?",
  turnId: "p4",
  agent: "email",
  skipReview: true,
  turns: [
    { id: "p1", route: "hermes", status: "completed", text: "oi", createdAt: "2026-09-14T14:40:00.000Z", finishedAt: "2026-09-14T14:41:00.000Z", steps: [], entities: [], message: "Oi." },
    { id: "p2", route: "steps", status: "completed", text: "almocei arroz", createdAt: "2026-09-14T14:48:00.000Z", finishedAt: "2026-09-14T14:49:00.000Z", steps: [], entities: [], agent: "refeicoes", message: "Registrei." },
    { id: "p3", route: "steps", status: "completed", text: "mais feijão", createdAt: "2026-09-14T14:50:00.000Z", finishedAt: "2026-09-14T14:51:00.000Z", steps: [], entities: [], agent: "refeicoes", message: "Somei." },
    { id: "p4", route: "steps", status: "completed", text: "e o treino de hoje?", createdAt: "2026-09-14T14:52:00.000Z", finishedAt: "2026-09-14T14:53:00.000Z", steps: [], entities: [], agent: "email", message: "Corrida de 5 km." },
    { id: "p5", route: "model", status: "completed", text: "valeu", createdAt: "2026-09-14T14:54:00.000Z", finishedAt: "2026-09-14T14:55:00.000Z", steps: [], entities: [], message: "De nada." },
  ],
});

const chatCases = { open: conversation, running: conversationRunning, done: conversationDone, hermes: conversationHermes, bare: conversationBare, bareOpen: conversationBareOpen, mixed: conversationMixed, profiled: conversationProfiled };

/** Agora, para o "hoje" e o "ontem" da hora da última mensagem. */
const CHAT_NOW = "2026-09-14T18:00:00.000Z";
const CHAT_MOMENTS = ["2026-09-14T10:42:00.000Z", "2026-09-14T03:30:00.000Z", "2026-09-13T22:12:00.000Z", "2026-09-10T12:00:00.000Z", "2025-12-31T12:00:00.000Z"];

const statuses = [
  "preparing", "queued", "starting", "running", "waiting", "awaiting_transcription", "completed", "interrupted", "failed", "cancelled", "rolled_back",
] as const;
const stepCases = [
  [],
  steps,
  steps.map((step) => ({ ...step, status: "completed" })),
  [{ id: "s1", agent: "router", label: "Só um passo", status: "running" }],
  [{ id: "s1", agent: "router", label: "Falhou aqui", status: "failed" }, { id: "s2", agent: "writer", label: "Nem começou", status: "queued" }],
];
const FAILURE_CODES = [
  "invalid_input",
  "forbidden",
  "limit_reached",
  "conflict",
  "unavailable",
  "cancelled",
  "internal",
  "connection_lost",
  "connection_failed",
  "session_expired",
] as const;
const ARTIFACT_TYPES = ["text", "food", "sleep", "training", "workout", "skill", "agent", "router"] as const;

/** Os nomes dos tipos de entrada, lidos do `KIND_NAMES` do web (o módulo é um `.tsx` com CSS, que o Node não importa). */
function kindNames(): Record<string, string> {
  const source = readFileSync(new URL("../../../apps/web/src/components/hub/agent-trace.tsx", import.meta.url), "utf8");
  const block = /export const KIND_NAMES[^=]*=\s*\{([^}]*)\}/.exec(source)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/(\w+):\s*"([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

export function agentRequestFixtures(): Record<string, unknown> {
  const detail = taskDetailFixtures();
  const agentTask = detail["task-detail-agent"] as Record<string, unknown>;
  return {
    "request-running": running,
    "request-done": done,
    /** O pedido que terminou, com a situação com que nasce, e as respostas do `PUT` que a muda. */
    "request-done-to-review": request({ ...done, situation: "to_review" }),
    "request-failed": request({ ...running, status: "failed", errorCode: "limit_reached", progress: undefined }),
    "request-failed-bare": request({ ...running, status: "failed", progress: undefined }),
    "request-cancelled": request({ ...running, status: "cancelled", progress: undefined }),
    "request-waiting": request({ ...running, status: "waiting", progress: undefined }),
    "request-queued": request({ id: "task-agent", status: "queued" }),
    "request-bare": request({ id: "task-agent", status: "running", trace: undefined }),
    "request-no-progress": request({ ...running, progress: undefined }),
    "request-first": first,
    "request-follow-running": follow,
    "request-follow-done": request({ ...follow, status: "completed", progress: undefined }),
    "request-follow-failed": request({ ...follow, status: "failed", errorCode: "unavailable", progress: undefined }),
    "request-accepted": { requestId: "req-new" },
    "request-chat": conversation,
    "request-chat-running": conversationRunning,
    "request-chat-done": conversationDone,
    "request-chat-hermes": conversationHermes,
    /** As conversas que o chat abre pelo detalhe: por passos, do Hermes, do modelo, com um turno rodando e com um turno que falhou. */
    "chat-open-steps": openConversation({ turns: openSteps }),
    /** A conversa atendida por perfis (spec 321): cada turno traz o perfil que o atendeu. */
    "chat-open-profiled": openConversation({ agent: "email", turns: openSteps.map((turn, index) => ({ ...turn, agent: index === 0 ? "refeicoes" : "email" })) as typeof openSteps }),
    "chat-open-hermes": openConversation({ turns: openSteps.map((turn) => ({ ...turn, route: "hermes" })) }),
    /** O chat local (ADR 0032): os turnos na rota `local`, respondidos pelo Claude da máquina de origem; o chat só os lê. */
    "chat-open-local": openConversation({
      route: "local",
      turns: openSteps.map((turn) => ({ ...turn, route: "local", answeredBy: { provider: "anthropic", model: "claude-opus-5" } })),
    }),
    /** O chat local com o turno rodando na máquina de origem: o chat o acompanha, mas não o cancela. */
    "chat-open-local-running": openConversation({
      route: "local", status: "running", message: undefined,
      turns: [{ id: "t1", route: "local", status: "running", text: "monte meus treinos da semana", createdAt: "2026-09-14T14:48:00.000Z", steps: [], entities: [] }],
    }),
    /** Os textos do chat local, pelas constantes do web (`lib/tasks/local-chat.ts`). */
    "local-chat-text": { routeName: LOCAL_ROUTE_NAME, readOnlyText: LOCAL_READ_ONLY_TEXT },
    "chat-open-model": openConversation({ model: openModel, turns: openSteps.map((turn) => ({ ...turn, route: "model" })) }),
    "chat-open-running": openConversation({
      status: "running", progress: "Editando a tarefa de quinta", message: undefined,
      turns: [openSteps[0], { id: "t2", route: "steps", status: "running", text: "passe o de quinta para sexta", createdAt: "2026-09-14T14:58:00.000Z", steps: [], entities: [], progress: "Editando a tarefa de quinta" }],
    }),
    "chat-open-failed": openConversation({
      status: "failed", errorCode: "limit_reached", message: undefined,
      turns: [{ id: "t1", route: "steps", status: "failed", text: "monte meus treinos da semana", createdAt: "2026-09-14T14:48:00.000Z", finishedAt: "2026-09-14T14:48:20.000Z", steps: [], entities: [], errorCode: "limit_reached" }],
    }),
    /** A resposta de `POST /api/requests` que continua a conversa: o id é o da própria tarefa. */
    "chat-open-accepted": { requestId: "chat-1" },
    /** A conversa terminada, Revisada desligada (os dois ícones desligados): cada turno termina para revisar. */
    "request-chat-skip-off": request({ ...conversationDone, skipReview: false, bookmarked: false, situation: "to_review" }),
    /** A conversa terminada e guardada: Guardada ligada, Revisada desligada. */
    "request-chat-bookmarked": request({ ...conversationDone, skipReview: false, bookmarked: true, situation: "bookmarked" }),
    /** As conversas que o chat abre, na escolha de revisão: guardada, sem nenhum dos dois ícones e com o turno rodando. */
    "chat-open-bookmarked": openConversation({ turns: openSteps, skipReview: false, bookmarked: true, situation: "bookmarked" }),
    "chat-open-to-review": openConversation({ turns: openSteps, skipReview: false, bookmarked: false, situation: "to_review" }),
    /** As respostas de `PUT /api/requests/{id}/skip-review` com `{ choice }` (`ConversationSkipReviewDto`): a escolha que ficou e a situação, na hora, num turno fechado. */
    "chat-review-bookmarked": {
      skipReview: false,
      bookmarked: true,
      choice: "bookmarked",
      situation: "bookmarked",
      message: "A conversa está guardada: cada turno termina guardado.",
    },
    "chat-review-reviewed": {
      skipReview: true,
      bookmarked: false,
      choice: "reviewed",
      situation: "reviewed",
      message: "A conversa está revisada: cada turno concluído termina revisado.",
    },
    "chat-review-to-review": {
      skipReview: false,
      bookmarked: false,
      choice: "to_review",
      situation: "to_review",
      message: "A conversa está para revisão: Revisada e Guardada ficaram desligadas.",
    },
    /** O que o detalhe da conversa lê dos pedidos acima, pelas funções do web (`chatConversationOf`, `modelsOf`, `momentOfDay`). */
    "chat-conversation-text": {
      now: CHAT_NOW,
      cases: Object.entries(chatCases).map(([name, input]) => ({ name, request: input, view: chatConversationOf(input as never), models: modelsOf(input as never), agents: agentLabelsOf(input.turns ?? []) })),
      moments: CHAT_MOMENTS.map((instant) => ({ instant, label: momentOfDay(instant, new Date(CHAT_NOW)) })),
    },
    "task-detail-agent-linked": { ...agentTask, parentTaskId: "task-parent", subtaskIds: ["task-sub-1"] },
    "task-detail-agent-done": { ...agentTask, status: "completed", finishedAt: "2026-09-14T14:58:00.000Z", revision: 2 },
    "agent-request-text": {
      open: statuses.map((status) => ({ status, open: isOpenRequest(status) })),
      steps: stepCases.map((list) => {
        const parsed = requestSchema.shape.steps.parse(list);
        return { steps: parsed, progress: stepProgress(parsed), running: runningStepLabel({ steps: parsed }) ?? null };
      }),
      entries: entries.map((entry) => ({ entry, text: entryText(entry as never) })),
      operations: ["create", "update", "delete"].map((operation) => ({ operation, label: entityOperationLabel(operation as never) })),
      entities: [
        ...entities,
        ...ARTIFACT_TYPES.map((artifactType) => ({ kind: "artifact", id: `a-${artifactType}`, name: artifactType, artifactType, operation: "create", linkedTo: [] })),
      ].map((entity) => ({ entity, label: entityKindLabel(entity as never) })),
      failures: FAILURE_CODES.map((code) => ({ code, text: agentFailureText(code) })),
      kinds: kindNames(),
      agentLabels: AGENT_LABEL_CASES.map(({ agent, route }) => ({ agent: agent ?? null, route: route ?? null, label: agentLabel(agent, route) ?? null })),
    },
  };
}
