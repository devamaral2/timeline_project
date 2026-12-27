/**
 * Fixtures do detalhe da tarefa de agente: as respostas de `GET /api/requests/{id}` validadas pelo `requestSchema` do
 * contrato e as saídas das funções do web que o detalhe usa (`isOpenRequest`, `stepProgress`, `runningStepLabel`,
 * `entryText`, `entityOperationLabel`, `entityKindLabel`, `agentFailureText`, `KIND_NAMES`).
 */
import { readFileSync } from "node:fs";
import { externalWriteTraceEntry } from "../../../packages/contracts/src/agent-runs/external-write";
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { agentFailureText } from "../../../apps/web/src/lib/agent-chat/use-agent-chat";
import {
  entityKindLabel,
  entityOperationLabel,
  entryText,
  isOpenRequest,
  runningStepLabel,
  stepProgress,
} from "../../../apps/web/src/lib/tasks/agent-request-model";
import { LOCAL_READ_ONLY_TEXT, localName } from "../../../apps/web/src/lib/tasks/local-chat";
import { AGENT_SKILLS_PROJECT, PERSONAL_PROJECT } from "./project";

type RequestInput = Record<string, unknown> & { id: string };

function request(input: RequestInput) {
  return requestSchema.parse({
    kind: "request",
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
      id: "m1", route: "model", status: "completed", text: "monte meus treinos da semana", createdAt: "2026-09-14T14:48:00.000Z",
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

/** O segundo turno rodando, com o passo em curso que o detalhe mostra na prévia. */
const conversationRunning = request({ ...conversation, status: "running", progress: "Editando a tarefa de quinta" });

/** Um turno fechado de uma conversa aberta no chat: [index] dá o id e a hora, [route] a rota em que ele rodou. */
function openTurn(index: number, text: string, message: string, route = "steps") {
  // Pelo Date: do terceiro turno em diante os minutos passam da hora.
  const at = (second: number) => new Date(Date.UTC(2026, 8, 14, 14, 48 + index * 5, second)).toISOString();
  return {
    id: `t${index}`, runId: `run-${index}`, route, status: "completed", text, createdAt: at(0), finishedAt: at(40),
    steps: [], entities: [], message,
    trace: { route, status: "done", fields: [], entries: [{ id: `e${index}`, kind: "request", label: "Pedido", summary: text, status: "done", startedAt: at(5) }] },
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
/** Um turno com duas escritas externas no rastro (história 11 da spec #569): as entradas saem da mesma função da API. */
const writeTurn = {
  ...openTurn(1, "abra a issue e faça o merge", "Abri a issue; o merge espera a sua aprovação."),
  trace: {
    route: "steps", status: "done", fields: [],
    entries: [
      externalWriteTraceEntry("run-1-write-1", "2026-09-14T14:53:10.000Z", {
        toolCallId: "c1", service: "github", tool: "issue_write", operation: "issue.create", destination: { target: "dono/repo" }, outcome: "done", authorizedBy: "rule",
      }),
      externalWriteTraceEntry("run-1-write-2", "2026-09-14T14:53:20.000Z", {
        toolCallId: "c2", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "dono/repo", number: 3 }, outcome: "held",
      }),
    ],
  },
};

/** O id de uma conversa sem tarefa: nenhuma fixture de tarefa usa este id. */
const CONVERSATION_ONLY_ID = "conv-9f3a";
const openModel = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" };

/** A tarefa agendada que o primeiro turno criou e que aguarda a ativação (ADR 0081): o cartão do chat. */
const scheduledCard = { id: "routine-diaria", name: "Resumo dos e-mails", awaitingActivation: true };
const scheduledModelTurns = openSteps.map((turn, index) => ({ ...turn, route: "model", ...(index === 0 ? { scheduledTasks: [scheduledCard] } : {}) }));
/** Por passos: o primeiro turno responde e traz o cartão; o segundo só a resposta; o terceiro só o cartão, sem texto. */
const scheduledStepsTurns = [
  { ...openSteps[0], scheduledTasks: [scheduledCard] },
  openSteps[1],
  { ...openTurn(3, "e um aviso todo dia", ""), scheduledTasks: [{ id: "agendada-voos", name: "Aviso diário", awaitingActivation: true }] },
];

const statuses = ["queued", "running", "waiting", "completed", "interrupted", "failed", "cancelled"] as const;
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
  "prompt_injection",
  "free_limit_reached",
  "free_step_limit",
  "free_unavailable",
  "admin_only_model",
  "open_run_limit",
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
  return {
    "request-running": running,
    "request-done": done,
    "request-accepted": { requestId: "req-new" },
    /**
     * Os dois 409 distintos de `POST /api/requests/{id}/cancel` (corpo `{ error }` do `HttpError`). Os textos são os de
     * `FOOD_CANCEL_CONFLICT` e `LOCAL_CANCEL_CONFLICT` em `apps/api/src/api-core/requests/agent-requests.ts`; o gerador não
     * importa `apps/api`, então são literais e o teste de integração da API é quem os trava.
     */
    "request-cancel-conflict-food": { error: "Delete the food artifact to stop its generation" },
    "request-cancel-conflict-local": { error: "A local chat turn is cancelled on the desktop only; the API does not run it" },
    "request-chat": conversation,
    "request-chat-running": conversationRunning,
    "request-chat-done": conversationDone,
    /** As conversas que o chat abre pelo detalhe: por passos, do modelo, com um turno rodando e com um turno que falhou. */
    "chat-open-steps": openConversation({ turns: openSteps }),
    /** O chat local (ADR 0032): os turnos na rota `local`, respondidos pelo Claude da máquina de origem; o chat só os lê. */
    "chat-open-local": openConversation({
      route: "local", local: { program: "claude" },
      turns: openSteps.map((turn) => ({ ...turn, route: "local", answeredBy: { provider: "anthropic", model: "claude-opus-5" } })),
    }),
    /** O chat local com o turno rodando na máquina de origem: o chat o acompanha, mas não o cancela. */
    "chat-open-local-running": openConversation({
      route: "local", local: { program: "claude" }, status: "running", message: undefined,
      turns: [{ id: "t1", route: "local", status: "running", text: "monte meus treinos da semana", createdAt: "2026-09-14T14:48:00.000Z", steps: [], entities: [] }],
    }),
    /** O chat local de outro programa, com o turno andando: o nome vai no título, no passo em curso e no processo. */
    "chat-open-local-codex": openConversation({
      route: "local", local: { program: "codex" }, status: "running", message: undefined,
      turns: [{ id: "t1", route: "local", status: "running", text: "monte meus treinos da semana", createdAt: "2026-09-14T14:48:00.000Z", steps: [], entities: [], trace: { route: "local", local: { program: "codex" }, status: "running", fields: [], entries: [] } }],
    }),
    /** O mesmo turno terminado: quem respondeu vem relatado, e a resposta o diz no rodapé. */
    "chat-open-local-codex-done": openConversation({
      route: "local", local: { program: "codex" },
      turns: [{ ...openTurn(1, "monte meus treinos da semana", "Criei os três treinos.", "local"), answeredBy: { provider: "openai", model: "gpt-x" } }],
    }),
    /** Os textos do chat local, pelo web (`lib/tasks/local-chat.ts`): o nome de cada programa que responde e a explicação. */
    "local-chat-text": {
      names: ([{ program: "claude" }, { program: "opencode", model: "openai/gpt-x" }, { program: "codex" }, { program: "local-model", model: "qwen3-8b" }, { program: "local-model" }, undefined] as const)
        .map((local) => ({ ...(local ? { local } : {}), name: localName(local) })),
      readOnlyText: LOCAL_READ_ONLY_TEXT,
    },
    /**
     * A conversa antiga da rota `hermes` (S27b/S31b, spec 346): o servidor de antes a devolvia com esse codigo, que o app nao conhece e o contrato de hoje recusa (nao passa pelo schema). Ela
     * abre como a do assistente, sem modo, o mesmo que o web e o desktop fazem.
     */
    "chat-open-legacy-hermes": (({ route: _route, turns, ...rest }) => ({ ...rest, route: "hermes", turns: turns.map((turn: Record<string, unknown>) => ({ ...turn, route: "hermes" })) }))(openConversation({ turns: openSteps })),
    "chat-open-writes": openConversation({ turns: [writeTurn] }),
    "chat-open-model": openConversation({ model: openModel, turns: openSteps.map((turn) => ({ ...turn, route: "model" })) }),
    "chat-open-scheduled-model": openConversation({ model: openModel, turns: scheduledModelTurns }),
    "chat-open-scheduled-steps": openConversation({ turns: scheduledStepsTurns }),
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
    /**
     * A conversa que so existe no `agents.db` (S19/S22a, spec 346): o id e de conversa e nenhuma tarefa responde por ele. O
     * `GET /api/requests/{id}` a devolve na forma de sempre, e o detalhe dela (S31a) le so isto.
     */
    "request-conversation": openConversation({ id: CONVERSATION_ONLY_ID, turns: openSteps, skipReview: true, bookmarked: false, situation: "reviewed" }),
    "request-conversation-running": openConversation({
      id: CONVERSATION_ONLY_ID, skipReview: true, bookmarked: false, status: "running", progress: "Editando a tarefa de quinta", message: undefined,
      turns: [openSteps[0], { id: "t2", route: "steps", status: "running", text: "passe o de quinta para sexta", createdAt: "2026-09-14T14:58:00.000Z", steps: [], entities: [], progress: "Editando a tarefa de quinta" }],
    }),
    /** A conversa local (S24): so conversa, na rota `local`; o app so a le. */
    "request-conversation-local": openConversation({
      id: CONVERSATION_ONLY_ID, route: "local", local: { program: "claude" }, situation: "reviewed",
      turns: openSteps.map((turn) => ({ ...turn, route: "local", answeredBy: { provider: "anthropic", model: "claude-opus-5" } })),
    }),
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
    },
  };
}
