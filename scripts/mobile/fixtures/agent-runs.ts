/**
 * Fixtures da área de execuções de agente (S31b, spec 346): as respostas de `GET /api/agent-runs` e de
 * `GET /api/agent-runs/{id}` validadas pelos schemas do contrato e as saídas das funções do web que dão nome à execução
 * (`runTitle`, `durationLabel`, `runPhase`, `runKindMeta`, `agentRunStatusName`). A porta Kotlin é conferida contra elas.
 *
 * As threads (ADR 0045) entram aqui também: a lista e o detalhe de `GET /api/threads*` validados por `threadPageSchema` e
 * `threadDetailSchema`, e o nome, o grupo e a contagem que o web dá a cada uma (`threadTitle`, `groupOf`, `runCountLabel`).
 */
import { AGENT_RUN_STATUSES, isActiveAgentRun, isOpenAgentRun } from "../../../packages/contracts/src/agent-runs/agent-run-status";
import { agentRunDetailSchema, agentRunSchema, threadDetailSchema, threadSchema } from "../../../packages/contracts/src/schemas";
import { durationLabel, runMeta, runPhase, runTitle } from "../../../apps/web/src/lib/agent-runs/run-extras";
import { runKindMeta } from "../../../apps/web/src/lib/agent-runs/run-kinds";
import { agentRunStatusName } from "../../../apps/web/src/lib/agent-runs/run-list";
import { runStatusView } from "../../../apps/web/src/lib/agent-runs/run-status";
import { groupOf, isThreadActive, isThreadRunning, runCountLabel, threadTitle } from "../../../apps/web/src/lib/threads/thread-groups";
import { PERSONAL_PROJECT } from "./project";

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
    situation: null,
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
const awaitingTurn = run({ id: "run-chat-3", kind: "chat-turn", status: "awaiting_user", prompt: "Qual treino hoje?", finishedAt: null, conversationId: "thread-conversa", threadId: "thread-conversa", createdAt: at("13:10:00"), startedAt: at("13:10:01") });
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

const threadDetail = threadDetailSchema.parse({ ...threadOf({ id: "thread-conversa", kind: "chat", title: "Treinos da semana", situation: "awaiting_review", updatedAt: at("13:10:20") }, failedTurn, 2), runs: [firstTurn, failedTurn] });
const routineDetail = threadDetailSchema.parse({ ...threadOf({ id: "routine-vazia", kind: "routine", title: "Backup semanal", situation: "routines", updatedAt: at("12:00:00") }, null, 0), runs: [] });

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

export function agentRunFixtures(): Record<string, unknown> {
  return {
    "agent-runs-status-list": statusRuns,
    "agent-runs-status-model": statusRuns.map(derivedStatus),
    "threads-status-list": { items: statusThreads, nextCursor: null },
    "threads-status-model": statusThreads.map((thread) => ({ id: thread.id, active: isThreadActive(thread), running: isThreadRunning(thread), statusName: thread.status ? agentRunStatusName(thread.status) : null })),
    /** A thread de chat que parou numa pergunta: duas execucoes, a ultima aguardando resposta, na situacao Aguardando revisao. */
    "thread-detail-awaiting": threadDetailSchema.parse({
      ...threadOf({ id: "thread-conversa", kind: "chat", title: "Treinos da semana", situation: "awaiting_review", updatedAt: at("13:10:20") }, awaitingTurn, 2),
      runs: [firstTurn, awaitingTurn],
    }),
    "agent-run-awaiting": detail({ id: "run-chat-3", kind: "chat-turn", status: "awaiting_user", prompt: "Qual treino hoje?", finishedAt: null, conversationId: "thread-conversa", threadId: "thread-conversa" }),
    "threads-list": { items: threads, nextCursor: null },
    "threads-page-1": { items: threads.slice(0, 3), nextCursor: "cursor-2" },
    "threads-page-2": { items: threads.slice(3), nextCursor: null },
    "threads-empty": { items: [], nextCursor: null },
    "thread-detail": threadDetail,
    "thread-detail-reserved": { ...threadDetail, situation: "reserved" },
    "thread-detail-cleared": { ...threadDetail, situation: null },
    "thread-detail-routine": routineDetail,
    "threads-model": threads.map(derivedThread),
    "agent-runs-list": runs,
    "agent-runs-empty": [],
    "agent-run-deploy": detailDeploy,
    "agent-run-scheduled": detailScheduled,
    "agent-run-chat": detailChat,
    /** O deploy que terminou: a releitura que para o relógio da tela. */
    "agent-run-deploy-done": detail({ id: "run-deploy", kind: "deploy", status: "succeeded", meta: { title: "Deploy 09a2a33" } }, PERSONAL_PROJECT),
    "agent-runs-model": runs.map(derived),
  };
}
