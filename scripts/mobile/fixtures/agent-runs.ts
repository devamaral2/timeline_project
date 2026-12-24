/**
 * Fixtures da área de execuções de agente (S31b, spec 346): as respostas de `GET /api/agent-runs` e de
 * `GET /api/agent-runs/{id}` validadas pelos schemas do contrato e as saídas das funções do web que dão nome à execução
 * (`runTitle`, `durationLabel`, `runPhase`, `runKindMeta`, `agentRunStatusName`). A porta Kotlin é conferida contra elas.
 *
 * As threads (ADR 0045) entram aqui também: a lista e o detalhe de `GET /api/threads*` validados por `threadPageSchema` e
 * `threadDetailSchema`, e o nome, o grupo e a contagem que o web dá a cada uma (`threadTitle`, `groupOf`, `runCountLabel`).
 */
import { AGENT_RUN_STATUSES, isActiveAgentRun, isOpenAgentRun } from "../../../packages/contracts/src/agent-runs/agent-run-status";
import { agentRunDetailSchema, agentRunSchema, agentRunUpdatesPageSchema, projectSchema, threadDetailSchema, threadSchema } from "../../../packages/contracts/src/schemas";
import { applyUpdates, emptyTimeline } from "../../../apps/web/src/lib/agent-runs/timeline";
import { blockNumber, CONVERSATION_PAGE_SIZE, conversationStart, opensReading, threadKindLabel } from "../../../apps/web/src/lib/threads/thread-conversation";
import { durationLabel, runMeta, runPhase, runTitle } from "../../../apps/web/src/lib/agent-runs/run-extras";
import { KNOWN_RUN_KINDS, runKindMeta } from "../../../apps/web/src/lib/agent-runs/run-kinds";
import { agentRunStatusName } from "../../../apps/web/src/lib/agent-runs/run-list";
import { RUN_SITUATION_NAMES, RUN_SITUATION_OPTIONS } from "../../../apps/web/src/lib/agent-runs/run-situation-options";
import { runStatusView } from "../../../apps/web/src/lib/agent-runs/run-status";
import { runExcerpt } from "../../../apps/web/src/lib/threads/thread-detail";
import { promptInjectionMessage } from "../../../packages/contracts/src/agent/prompt-injection";
import { activeThreads, awaitsReply, filterThreads, groupOf, isThreadActive, isThreadRunning, runCountLabel, swipeTarget, THREAD_CHOICES, THREAD_GROUP_TITLES, THREAD_GROUPS, threadFacetDefs, threadTitle } from "../../../apps/web/src/lib/threads/thread-groups";
import { facetViews } from "../../../apps/web/src/lib/filters/facets";
import { ACAI_PROJECT, PERSONAL_PROJECT, TIMELINE_PROJECT } from "./project";

const at = (time: string) => `2026-12-04T${time}.000Z`;

function run(input: Record<string, unknown> & { id: string; kind: string }) {
  return agentRunSchema.parse({
    status: "succeeded",
    prompt: "",
    projectId: null,
    result: null,
    error: null,
    createdAt: at("13:00:00"),
    startedAt: at("13:00:05"),
    finishedAt: at("13:01:05"),
    phase: null,
    conversationId: null,
    threadId: `thread-${String(input.id)}`,
    meta: {},
    ...input,
  });
}

function detail(input: Parameters<typeof run>[0], project: typeof PERSONAL_PROJECT | null = null) {
  return agentRunDetailSchema.parse({ ...run(input), project, tasks: [], artifacts: [] });
}

/** A lista de `GET /api/agent-runs`, da mais nova para a mais antiga: um de cada tipo que a tela nomeia, e um tipo que ela não conhece. */
const runs = [
  run({ id: "run-deploy", kind: "deploy", status: "running", finishedAt: null, meta: { title: "Deploy 09a2a33" } }),
  run({ id: "run-scheduled", kind: "scheduled-run", status: "failed", prompt: "Resumir os e-mails da noite\nem três linhas", error: "Sem resposta do modelo", phase: "interrupted", meta: { scheduledTaskId: "sched-1", attempt: 2 } }),
  run({ id: "run-chat", kind: "chat-turn", prompt: "Como estão meus treinos?", conversationId: "conv-1" }),
  run({ id: "run-queued", kind: "transcription", status: "queued", prompt: "https://youtu.be/dQw4w9WgXcQ", startedAt: null, finishedAt: null, phase: "awaiting_transcription", meta: { url: "https://youtu.be/dQw4w9WgXcQ" } }),
  run({ id: "run-future", kind: "novo-tipo", prompt: "x".repeat(120) }),
];

const detailDeploy = detail({ id: "run-deploy", kind: "deploy", status: "running", finishedAt: null, meta: { title: "Deploy 09a2a33" } }, PERSONAL_PROJECT);
const detailScheduled = detail({ id: "run-scheduled", kind: "scheduled-run", status: "failed", prompt: "Resumir os e-mails da noite", error: "Sem resposta do modelo", meta: { scheduledTaskId: "sched-1", attempt: 2 } }, PERSONAL_PROJECT);
const detailChat = detail({ id: "run-chat", kind: "chat-turn", prompt: "Como estão meus treinos?", conversationId: "conv-1" });

const derived = (item: ReturnType<typeof run>) => ({
  id: item.id,
  title: runTitle(item),
  kindLabel: runKindMeta(item.kind).label,
  reviewable: runKindMeta(item.kind).reviewable,
  statusName: agentRunStatusName(item.status),
  phase: runPhase(item),
  duration: durationLabel(item.startedAt, item.finishedAt),
  scheduledTaskId: runMeta(item).scheduledTaskId ?? null,
  attempt: runMeta(item).attempt ?? null,
});

const THREAD_PROJECT = PERSONAL_PROJECT.id;

function threadOf(input: Record<string, unknown> & { id: string }, last: ReturnType<typeof run> | null, runCount: number) {
  return {
    kind: "run",
    title: null,
    projectId: THREAD_PROJECT,
    situation: "awaiting_review",
    schedule: null,
    status: last?.status ?? null,
    phase: last?.phase ?? null,
    lastRun: last ? { id: last.id, kind: last.kind, status: last.status, phase: last.phase, createdAt: last.createdAt, finishedAt: last.finishedAt } : null,
    runCount,
    createdAt: at("12:00:00"),
    updatedAt: at("13:01:05"),
    ...input,
  };
}

const failedTurn = run({ id: "run-chat-2", kind: "chat-turn", status: "failed", prompt: "E o de pernas?", error: "Sem resposta do modelo", conversationId: "thread-conversa", threadId: "thread-conversa", createdAt: at("13:10:00"), startedAt: at("13:10:01"), finishedAt: at("13:10:20") });
const firstTurn = run({ id: "run-chat-1", kind: "chat-turn", prompt: "Como estão meus treinos?", conversationId: "thread-conversa", threadId: "thread-conversa" });
const awaitingTurn = run({
  id: "run-chat-3", kind: "chat-turn", status: "awaiting_user", prompt: "Qual treino hoje?", finishedAt: null, conversationId: "thread-conversa", threadId: "thread-conversa",
  createdAt: at("13:10:00"), startedAt: at("13:10:01"), meta: { askUser: { question: "Treino de pernas ou de costas?" } },
});
const deployRun = run({ id: "run-deploy", kind: "deploy", status: "running", finishedAt: null, meta: { title: "Deploy 09a2a33" }, threadId: "run-deploy" });
const routineRun = run({ id: "run-routine-1", kind: "scheduled-run", prompt: "Resumir os e-mails da noite", threadId: "routine-1", meta: { scheduledTaskId: "routine-1", attempt: 1 } });

/** A lista de `GET /api/threads`: uma de cada grupo (a do topo espera revisão), a rotina sem disparo e a thread comum. */
const threads = [
  threadOf({ id: "thread-conversa", kind: "chat", title: "Treinos da semana", situation: "awaiting_review", updatedAt: at("13:10:20") }, failedTurn, 2),
  threadOf({ id: "run-deploy", title: "Deploy 09a2a33", updatedAt: at("13:00:05") }, deployRun, 1),
  threadOf({ id: "routine-1", kind: "routine", title: "Resumo da noite", situation: "routines", updatedAt: at("12:30:00") }, routineRun, 1),
  threadOf({ id: "routine-vazia", kind: "routine", title: "Backup semanal", situation: "routines", updatedAt: at("12:00:00") }, null, 0),
  threadOf({ id: "thread-guardada", title: "Planejar a viagem", situation: "reserved", updatedAt: at("11:00:00") }, run({ id: "run-guardada", kind: "general-agent", prompt: "Planejar a viagem", threadId: "thread-guardada" }), 1),
  threadOf({ id: "thread-pronta", title: "Pesquisar passagens", situation: "finished", updatedAt: at("10:00:00") }, run({ id: "run-pronta", kind: "general-agent", prompt: "Pesquisar passagens", threadId: "thread-pronta" }), 1),
  threadOf({ id: "thread-recente", title: null, updatedAt: at("09:00:00") }, run({ id: "run-recente", kind: "voice", prompt: "comecei a estudar", threadId: "thread-recente" }), 1),
].map((thread) => threadSchema.parse(thread));

/**
 * A gaveta de filtros da lista de threads (spec 364, #371): threads de tres projetos (a `diario`, a `Açaí` e a
 * `timeline_project`) e, para cada busca e escolha de fichas, o que o web responde: os ids que passam e as fileiras de fichas
 * (`filterThreads`, `facetViews` sobre `threadFacetDefs`). A porta Kotlin e conferida contra elas.
 */
const filterProjects = projectSchema.array().parse([PERSONAL_PROJECT, ACAI_PROJECT, TIMELINE_PROJECT]);
const filterThreadsList = [
  threadOf({ id: "f-treino", kind: "chat", title: "Treinos da semana", situation: "awaiting_review", updatedAt: at("13:10:20") }, failedTurn, 2),
  threadOf({ id: "f-deploy", projectId: ACAI_PROJECT.id, title: "Deploy do Açaí", updatedAt: at("13:00:05") }, deployRun, 1),
  threadOf({ id: "f-noite", kind: "routine", title: "Resumo da noite", situation: "routines", updatedAt: at("12:30:00") }, routineRun, 1),
  threadOf({ id: "f-fornecedores", projectId: ACAI_PROJECT.id, title: "Pesquisar fornecedores", situation: "reserved", updatedAt: at("11:00:00") }, run({ id: "run-fornecedores", kind: "general-agent", prompt: "Pesquisar fornecedores", threadId: "f-fornecedores" }), 1),
  threadOf({ id: "f-timeline", projectId: TIMELINE_PROJECT.id, title: "Revisar o pipeline", updatedAt: at("10:00:00") }, run({ id: "run-timeline", kind: "general-agent", prompt: "Revisar o pipeline", threadId: "f-timeline" }), 1),
  threadOf({ id: "f-sem-titulo", projectId: TIMELINE_PROJECT.id, title: null, updatedAt: at("09:00:00") }, run({ id: "run-sem-titulo", kind: "voice", prompt: "comecei a estudar", threadId: "f-sem-titulo" }), 1),
].map((thread) => threadSchema.parse(thread));
const filterCases: Array<{ query: string; selection: Record<string, string[]> }> = [
  { query: "", selection: {} },
  { query: "TREINO", selection: {} },
  { query: "  ", selection: {} },
  { query: "acai", selection: {} },
  { query: "açaí", selection: {} },
  { query: "timeline", selection: {} },
  { query: "", selection: { project: [ACAI_PROJECT.id] } },
  { query: "", selection: { project: [ACAI_PROJECT.id, TIMELINE_PROJECT.id] } },
  { query: "pesquisar", selection: { project: [ACAI_PROJECT.id] } },
  { query: "pesquisar", selection: { project: [PERSONAL_PROJECT.id] } },
  { query: "nada disso existe", selection: {} },
];
const filterModel = filterCases.map(({ query, selection }) => ({
  query,
  selection,
  ids: filterThreads(filterThreadsList, { query, selection }, filterProjects).map((thread) => thread.id),
  views: facetViews(filterThreads(filterThreadsList, { query, selection: {} }, filterProjects), threadFacetDefs(filterProjects), selection),
}));

const threadDetail = threadDetailSchema.parse({ ...threadOf({ id: "thread-conversa", kind: "chat", title: "Treinos da semana", situation: "awaiting_review", updatedAt: at("13:10:20") }, failedTurn, 2), runs: [firstTurn, failedTurn] });
const routineDetail = threadDetailSchema.parse({ ...threadOf({ id: "routine-vazia", kind: "routine", title: "Backup semanal", situation: "routines", updatedAt: at("12:00:00") }, null, 0), runs: [] });

/**
 * A conversa de leitura das threads que nao sao chat (spec 364, #368): uma rotina com duas execucoes, cada uma com o log
 * (pedido e resposta), uma rotina longa (12 execucoes, para a pagina) e o que o web calcula para a janela, o `#n` e o tipo.
 */
const at2 = (day: number) => `2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z`;
const resumoRuns = [1, 2].map((n) =>
  run({ id: `run-resumo-${n}`, kind: "scheduled-run", prompt: "Resumir os e-mails da noite", threadId: "routine-resumo", createdAt: at2(9 + n), startedAt: at2(9 + n), finishedAt: at2(9 + n), meta: { scheduledTaskId: "routine-resumo", attempt: n } }),
);
const routineRuns = threadDetailSchema.parse({ ...threadOf({ id: "routine-resumo", kind: "routine", title: "Resumo da noite", situation: "routines", updatedAt: at2(11) }, resumoRuns[1], 2), runs: resumoRuns });
const longRuns = Array.from({ length: 12 }, (_, index) =>
  run({ id: `run-longa-${index + 1}`, kind: "scheduled-run", prompt: "Backup semanal", threadId: "routine-longa", createdAt: at2(index + 1), startedAt: at2(index + 1), finishedAt: at2(index + 1) }),
);
const routineLong = threadDetailSchema.parse({ ...threadOf({ id: "routine-longa", kind: "routine", title: "Backup semanal", situation: "routines", updatedAt: at2(12) }, longRuns[11], 12), runs: longRuns });

const updatesPage = (updates: Array<{ seq: number; type: string; data: unknown }>) =>
  agentRunUpdatesPageSchema.parse({ items: updates.map((update) => ({ ...update, at: at("13:00:00") })), cursor: updates.at(-1)?.seq ?? 0, finished: true });
const answerLog = (answer: string) => updatesPage([
  { seq: 1, type: "run.queued", data: { kind: "scheduled-run" } },
  { seq: 2, type: "message", data: { role: "user", text: "Resumir os e-mails da noite" } },
  { seq: 3, type: "message", data: { role: "assistant", text: answer } },
]);

/** O log de um turno cheio: rascunho que a mensagem fecha, ferramenta, mensagem descartada, e uma mensagem que fica pendente. */
const fullLog = updatesPage([
  { seq: 1, type: "run.queued", data: { kind: "chat-turn" } },
  { seq: 2, type: "message", data: { role: "user", text: "Como estão meus treinos?" } },
  { seq: 3, type: "tool.started", data: { toolCallId: "t1", name: "list_tasks" } },
  { seq: 4, type: "text", data: { delta: "Olhando " } },
  { seq: 5, type: "text", data: { delta: "as tarefas" } },
  { seq: 6, type: "message.discarded", data: {} },
  { seq: 7, type: "tool.finished", data: { toolCallId: "t1", name: "list_tasks", isError: false } },
  { seq: 8, type: "text", data: { delta: "Três treinos" } },
  { seq: 9, type: "message", data: { role: "assistant", text: "Três treinos nesta semana." } },
  { seq: 10, type: "message", data: { role: "system", text: "ignorada" } },
  { seq: 11, type: "text", data: { delta: "Mais um detalhe" } },
  // Do servico do agente (ADR 0050): nenhum cliente os mostra, e a conversa passa por eles sem mudar (o rascunho fica).
  { seq: 12, type: "capability.unavailable", data: { name: "mcp:exa", reason: "not_connected" } },
  { seq: 13, type: "mcp.connected", data: { server: "context7", tools: 2 } },
  // Os papeis do agente geral (ADR 0051): o papel entra na decisao da roteadora e `role.applied` conta quando ele nao coube.
  { seq: 14, type: "role.applied", data: { requested: "coder", applied: "researcher", reason: "no_workspace" } },
  {
    seq: 15,
    type: "routing.decision",
    data: {
      destination: "agent",
      confidence: 0.9,
      answers: { web: { choice: "yes", confidence: 0.95, probability: 0.97 }, code: { choice: "no", confidence: 0.9, probability: 0.95 } },
      latencyMs: 410,
      model: "jev-1",
      source: "jev",
      role: "researcher",
      roleSource: "jev",
    },
  },
  // A roteadora de hoje (#452): o log dela abre como os das anteriores.
  {
    seq: 16,
    type: "routing.decision",
    data: {
      destination: "agent",
      confidence: 1,
      answers: {},
      latencyMs: 620,
      model: "modelo-do-roteador",
      source: "router",
      role: "organizador",
      roleSource: "router",
      label: "agente_1",
      agent: { id: "agente-1", name: "Revisor", icon: "glasses", role: "organizador", how: "Aponte o que mudar.", model: null },
    },
  },
  // A conferencia de conteudo (#449): o conteudo retido e o barrado entram no log e a conversa passa por eles sem mudar.
  { seq: 17, type: "content.withheld", data: { source: "web", tool: "web_read", address: "https://exemplo.test/a", reason: "timeout" } },
  { seq: 18, type: "content.blocked", data: { source: "terminal", tool: "bash" } },
  // Uma execucao antiga, roteada pelo modelo local que saiu (#458): o log dela continua abrindo.
  {
    seq: 19,
    type: "routing.decision",
    data: { destination: "agent", confidence: 1, answers: {}, latencyMs: 2500, model: "modelo-antigo", source: "bonsai", role: "researcher", roleSource: "bonsai" },
  },
]);
const conversationOf = (log: ReturnType<typeof updatesPage>) => {
  const timeline = applyUpdates(emptyTimeline(), log.items);
  return {
    cursor: timeline.cursor,
    messages: timeline.entries.flatMap((entry) => (entry.kind === "message" ? [{ role: entry.role, text: entry.text }] : [])),
    pending: timeline.pending,
  };
};

/**
 * O detalhe da thread (spec 364, #369): as escolhas da situacao por tipo de thread, o que cada situacao vale no seletor e a
 * trecho de uma linha de cada execucao, como o web os calcula.
 */
const excerptRuns = [
  run({ id: "excerpt-answer", kind: "chat-turn", result: { text: "\n\nTrês treinos nesta semana.\nMais um detalhe" } }),
  run({ id: "excerpt-screen", kind: "chat-turn", result: { text: '```openui-lang\nroot = Panel([Text("tela")])\n```\n\nO texto depois da tela.' } }),
  run({ id: "excerpt-blank", kind: "chat-turn", result: { text: "   " } }),
  run({ id: "excerpt-plain", kind: "chat-turn", result: "texto solto" }),
  run({ id: "excerpt-null", kind: "chat-turn" }),
  run({ id: "excerpt-failed", kind: "chat-turn", status: "failed", error: "Sem resposta\ndo modelo" }),
  run({ id: "excerpt-injection", kind: "chat-turn", status: "failed", error: promptInjectionMessage({ source: "web", tool: "web_fetch" }) }),
  run({ id: "excerpt-sensitive", kind: "chat-turn", status: "failed", error: "sensitive_data: the request carries a sensitive value (cpf)" }),
  run({ id: "excerpt-asking", kind: "chat-turn", status: "awaiting_user", finishedAt: null, meta: { askUser: { question: "Em qual projeto:\n Casa ou Trabalho?" } } }),
  run({ id: "excerpt-asking-empty", kind: "chat-turn", status: "awaiting_user", finishedAt: null }),
  run({ id: "excerpt-running", kind: "chat-turn", status: "running", finishedAt: null, result: { text: "ainda não" } }),
];
const threadDetailModel = {
  choices: THREAD_CHOICES,
  excerpts: excerptRuns.map((item) => ({ run: item, excerpt: runExcerpt(item) })),
};

const windowCases = [
  { total: 4, pages: 1, anchorIndex: null }, { total: 25, pages: 1, anchorIndex: null }, { total: 25, pages: 2, anchorIndex: null },
  { total: 25, pages: 3, anchorIndex: null }, { total: 25, pages: 1, anchorIndex: 12 }, { total: 25, pages: 2, anchorIndex: 12 }, { total: 25, pages: 1, anchorIndex: 20 },
];
const numberCases = [{ runCount: 3, loaded: 3, index: 1 }, { runCount: 250, loaded: 200, index: 0 }, { runCount: 250, loaded: 200, index: 199 }];
const kindCases = [
  { kind: "routine", runKinds: [] }, { kind: "local", runKinds: ["local-chat-turn"], local: { program: "claude" } }, { kind: "local", runKinds: ["local-chat-turn"], local: { program: "local-model", model: "qwen3-8b" } }, { kind: "run", runKinds: ["general-agent"] }, { kind: "run", runKinds: ["deploy"] }, { kind: "chat", runKinds: ["chat-turn"] },
] as const;

const derivedThread = (item: (typeof threads)[number]) => ({
  id: item.id,
  title: threadTitle(item),
  group: groupOf(item),
  runCountLabel: runCountLabel(item.runCount),
  statusName: item.status ? agentRunStatusName(item.status) : null,
});

/**
 * Uma execucao de cada status (os seis, com Aguardando resposta, ADR 0046): o que o web diz de cada um (nome curto e longo,
 * icone, tom, aberta, ativa) e o que a lista de threads diz da thread que tem esse status na ultima execucao. Sem fase: o aro
 * da fila que espera o transcritor (`awaiting_transcription`) o Android ainda nao desenha (so o web).
 */
const statusRuns = AGENT_RUN_STATUSES.map((status) =>
  run({
    id: `run-${status}`,
    kind: "chat-turn",
    status,
    prompt: `execucao ${status}`,
    conversationId: `thread-${status}`,
    threadId: `thread-${status}`,
    ...(status === "queued" || status === "running" || status === "awaiting_user" ? { finishedAt: null } : {}),
    ...(status === "queued" ? { startedAt: null } : {}),
  }),
);

const statusThreads = statusRuns.map((last) => threadSchema.parse(threadOf({ id: last.threadId, kind: "chat", title: last.prompt, updatedAt: at("13:01:05") }, last, 1)));

const derivedStatus = (item: ReturnType<typeof run>) => {
  const view = runStatusView(item.status, item.phase);
  return {
    id: item.id,
    status: item.status,
    name: view.name,
    longName: view.longName,
    icon: view.icon,
    tone: view.tone,
    open: isOpenAgentRun(item.status),
    active: isActiveAgentRun(item.status),
  };
};

/** O gesto de deslizar (web `swipeTarget`): para cada situacao, o que a direita e a esquerda fazem na thread comum, e na que tem agendamento. */
const SWIPE_SITUATIONS = ["awaiting_review", "reserved", "finished", "routines"] as const;
const swipeCases = SWIPE_SITUATIONS.flatMap((situation) =>
  [null, { mode: "repeat" as const, nextRunAt: null, awaitingActivation: false }].map((schedule) => ({
    situation,
    scheduled: schedule !== null,
    right: swipeTarget({ situation, schedule }, "right")?.situation ?? null,
    rightLabel: swipeTarget({ situation, schedule }, "right")?.label ?? null,
    left: swipeTarget({ situation, schedule }, "left")?.situation ?? null,
    leftLabel: swipeTarget({ situation, schedule }, "left")?.label ?? null,
  })),
);

export function agentRunFixtures(): Record<string, unknown> {
  return {
    "agent-runs-status-list": statusRuns,
    "agent-runs-status-model": statusRuns.map(derivedStatus),
    "threads-status-list": { items: statusThreads, nextCursor: null },
    "threads-status-model": statusThreads.map((thread) => ({ id: thread.id, active: isThreadActive(thread), running: isThreadRunning(thread), awaitsReply: awaitsReply(thread), statusName: thread.status ? agentRunStatusName(thread.status) : null })),
    /**
     * A situacao na lista de threads (spec 364, #370): as escolhas de cada tipo (Sem marcacao, e Padrao (Rotinas) na rotina), a
     * escolha que cada situacao mostra, a situacao que a linha mostra na hora ao limpar e as threads da faixa Em andamento.
     */
    "thread-situation-model": {
      groups: THREAD_GROUPS.map((group) => ({ group, title: THREAD_GROUP_TITLES[group] })),
      choices: THREAD_CHOICES,
      swipe: swipeCases,
      inProgress: activeThreads(statusThreads).map((thread) => thread.id),
    },
    /** A thread de chat que parou numa pergunta: duas execucoes, a ultima aguardando resposta, na situacao Aguardando revisao. */
    "thread-detail-awaiting": threadDetailSchema.parse({
      ...threadOf({ id: "thread-conversa", kind: "chat", title: "Treinos da semana", situation: "awaiting_review", updatedAt: at("13:10:20") }, awaitingTurn, 2),
      runs: [firstTurn, awaitingTurn],
    }),
    /**
     * A situação no detalhe da execução (spec 364, #372): `meta.situation` é a da thread na escolha antiga (a rota
     * `PUT /api/agent-runs/{id}/situation`), mesmo na execução que aguarda resposta e no registro automático (que não a
     * oferece); as opções e os nomes são os do web.
     */
    "agent-run-situation-to-review": detail({ id: "run-review", kind: "chat-turn", prompt: "resumo", conversationId: "thread-conversa", threadId: "thread-conversa", meta: { situation: "to_review" } }),
    "agent-run-situation-reviewed": detail({ id: "run-review", kind: "chat-turn", prompt: "resumo", conversationId: "thread-conversa", threadId: "thread-conversa", meta: { situation: "reviewed" } }),
    "agent-run-situation-bookmarked": run({ id: "run-review", kind: "chat-turn", prompt: "resumo", conversationId: "thread-conversa", threadId: "thread-conversa", meta: { situation: "bookmarked" } }),
    "agent-run-situation-awaiting": detail({ id: "run-review", kind: "chat-turn", status: "awaiting_user", prompt: "Qual treino hoje?", finishedAt: null, conversationId: "thread-conversa", threadId: "thread-conversa", meta: { situation: "reviewed" } }),
    "agent-run-situation-automatic": detail({ id: "run-review", kind: "save-content", prompt: "https://exemplo.com", meta: { situation: "reviewed" } }),
    "run-situation-model": { options: RUN_SITUATION_OPTIONS.map((situation) => ({ situation, name: RUN_SITUATION_NAMES[situation] })) },
    "agent-run-awaiting": detail({ id: "run-chat-3", kind: "chat-turn", status: "awaiting_user", prompt: "Qual treino hoje?", finishedAt: null, conversationId: "thread-conversa", threadId: "thread-conversa" }),
    "threads-list": { items: threads, nextCursor: null },
    "threads-page-1": { items: threads.slice(0, 3), nextCursor: "cursor-2" },
    "threads-page-2": { items: threads.slice(3), nextCursor: null },
    "threads-empty": { items: [], nextCursor: null },
    "threads-filter-list": { items: filterThreadsList, nextCursor: null },
    "threads-filter-model": filterModel,
    "thread-detail": threadDetail,
    "thread-detail-reserved": { ...threadDetail, situation: "reserved" },
    "thread-detail-finished": { ...threadDetail, situation: "finished" },
    /** A resposta do servidor ao gesto sobre cada thread da lista: a mesma thread, na situação a que o gesto a leva. */
    "thread-detail-pronta-review": threadDetailSchema.parse({ ...threads.find((thread) => thread.id === "thread-pronta"), situation: "awaiting_review", runs: [] }),
    "thread-detail-guardada-review": threadDetailSchema.parse({ ...threads.find((thread) => thread.id === "thread-guardada"), situation: "awaiting_review", runs: [] }),
    "thread-detail-routine": routineDetail,
    "threads-model": threads.map(derivedThread),
    "thread-detail-routine-runs": routineRuns,
    "thread-detail-routine-long": routineLong,
    "agent-run-updates-resumo-1": answerLog("Cinco e-mails: duas faturas e três avisos."),
    "agent-run-updates-resumo-2": answerLog("Sem e-mails novos."),
    "agent-run-updates-full": fullLog,
    "run-conversation-model": { updates: fullLog, expected: conversationOf(fullLog) },
    "thread-detail-model": threadDetailModel,
    "thread-conversation-model": {
      pageSize: CONVERSATION_PAGE_SIZE,
      windows: windowCases.map((input) => ({ ...input, start: conversationStart(input) })),
      numbers: numberCases.map((input) => ({ ...input, number: blockNumber(input) })),
      kinds: kindCases.map((item) => {
        const local = "local" in item ? item.local : undefined;
        return { kind: item.kind, runKinds: item.runKinds, ...(local ? { local } : {}), label: threadKindLabel(item.kind, item.runKinds.map((runKind) => ({ kind: runKind })), local), reads: opensReading(item.kind) };
      }),
    },
    "agent-runs-list": runs,
    /** A conversa local: a thread diz que programa do computador respondeu. */
    "thread-detail-local": threadDetailSchema.parse({ ...threadOf({ id: "thread-local", kind: "local", title: "Revisar o PR", situation: "awaiting_review", updatedAt: at("12:00:00") }, null, 0), local: { program: "opencode", model: "openai/gpt-x" }, runs: [] }),
    "agent-runs-empty": [],
    "agent-run-deploy": detailDeploy,
    "agent-run-scheduled": detailScheduled,
    "agent-run-chat": detailChat,
    /** O deploy que terminou: a releitura que para o relógio da tela. */
    "agent-run-deploy-done": detail({ id: "run-deploy", kind: "deploy", status: "succeeded", meta: { title: "Deploy 09a2a33" } }, PERSONAL_PROJECT),
    "agent-runs-model": runs.map(derived),
    /** O desenho do tipo (`runKindMeta().icon`, o `RunKindMark` do web) de cada tipo que o web nomeia e de um que não conhece. */
    "agent-run-kind-icons": [...KNOWN_RUN_KINDS, "novo-tipo"].map((kind) => ({ kind, icon: runKindMeta(kind).icon })),
  };
}
