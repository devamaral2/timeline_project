/**
 * Fixtures das threads com agendamento (spec das threads minimalistas): a lista com a rotina, a rotina por cron, a agendada de
 * uma vez que ainda não disparou, a thread comum e a rotina cancelada (Finalizadas, sem agendamento), e o detalhe de cada uma
 * validado por `threadDetailSchema`, com `schedule` (regra, instrução e agente). A porta Kotlin é conferida contra elas.
 *
 * Fica à parte de `agent-runs.ts` de propósito: aquele gerador importa funções do web que a tela nova troca.
 */
import { agentRunSchema, threadDetailSchema, threadSchema } from "../../../packages/contracts/src/schemas";
import { ACAI_PROJECT, PERSONAL_PROJECT } from "./project";

const at = (time: string) => `2026-12-04T${time}.000Z`;
const NEXT_RUN = "2026-12-05T11:00:00.000Z";

function run(input: Record<string, unknown> & { id: string; threadId: string }) {
  return agentRunSchema.parse({
    kind: "scheduled-run",
    status: "succeeded",
    prompt: "Resumir as notícias do dia",
    projectId: null,
    result: null,
    error: null,
    createdAt: at("08:00:00"),
    startedAt: at("08:00:05"),
    finishedAt: at("08:01:05"),
    phase: null,
    conversationId: null,
    meta: {},
    ...input,
  });
}

const dailyRule = { mode: "repeat", date: "", time: "08:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo" };
const onceRule = { mode: "once", date: "2026-12-06", time: "20:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo" };

function threadOf(input: Record<string, unknown> & { id: string }, last: ReturnType<typeof run> | null, runCount: number) {
  return {
    kind: "routine",
    title: null,
    projectId: PERSONAL_PROJECT.id,
    situation: "routines",
    schedule: null,
    status: last?.status ?? null,
    phase: last?.phase ?? null,
    lastRun: last ? { id: last.id, kind: last.kind, status: last.status, phase: last.phase, createdAt: last.createdAt, finishedAt: last.finishedAt } : null,
    runCount,
    createdAt: at("07:00:00"),
    updatedAt: at("08:01:05"),
    ...input,
  };
}

const dailyRuns = [1, 2].map((n) =>
  run({ id: `run-diaria-${n}`, threadId: "routine-diaria", createdAt: `2026-12-0${2 + n}T08:00:00.000Z`, startedAt: `2026-12-0${2 + n}T08:00:05.000Z`, finishedAt: `2026-12-0${2 + n}T08:01:05.000Z`, meta: { scheduledTaskId: "routine-diaria", attempt: 1 } }),
);
const dailyDetail = {
  ...threadOf(
    { id: "routine-diaria", title: "Leitura diária das notícias", schedule: { mode: "repeat", nextRunAt: NEXT_RUN, awaitingActivation: false } },
    dailyRuns[1],
    2,
  ),
  schedule: { mode: "repeat", nextRunAt: NEXT_RUN, awaitingActivation: false, rule: dailyRule, description: "Resumir as notícias do dia", agentName: "Notícias" },
  runs: dailyRuns,
};

const onceDetail = {
  ...threadOf({ id: "agendada-voos", title: "Pesquisar voos para março", situation: "reserved" }, null, 0),
  schedule: { mode: "once", nextRunAt: NEXT_RUN, awaitingActivation: false, rule: onceRule, description: "Pesquisar voos para março", agentName: "Viagens" },
  runs: [],
};

const cancelledDetail = {
  ...threadOf({ id: "routine-diaria", title: "Leitura diária das notícias", situation: "finished" }, dailyRuns[1], 2),
  schedule: null,
  runs: dailyRuns,
};

/** A thread da agenda de uma vez que já disparou: a execução anda, então a linha diz o status dela, não "Agendada". */
const runningOnce = run({ id: "run-voos", threadId: "agendada-rodando", status: "running", finishedAt: null, meta: { scheduledTaskId: "agendada-rodando", attempt: 1 } });
const onceRunningDetail = {
  ...threadOf({ id: "agendada-rodando", title: "Pesquisar hotéis", situation: "reserved", schedule: { mode: "once", nextRunAt: NEXT_RUN, awaitingActivation: false } }, runningOnce, 1),
  schedule: { mode: "once", nextRunAt: NEXT_RUN, awaitingActivation: false, rule: onceRule, description: "Pesquisar hotéis", agentName: "Viagens" },
  runs: [runningOnce],
};

/** A rotina diária depois de editada: outro título e outro projeto (o detalhe relê ao voltar da edição). */
const editedDetail = {
  ...dailyDetail,
  title: "Leitura das notícias da manhã",
  projectId: ACAI_PROJECT.id,
};

const threads = [
  threadOf({ id: "routine-diaria", title: "Leitura diária das notícias", schedule: { mode: "repeat", nextRunAt: NEXT_RUN, awaitingActivation: false } }, dailyRuns[1], 2),
  threadOf({ id: "routine-cron", title: "Backup semanal", schedule: { mode: "cron", nextRunAt: NEXT_RUN, awaitingActivation: false } }, null, 0),
  threadOf({ id: "agendada-voos", title: "Pesquisar voos para março", situation: "reserved", schedule: { mode: "once", nextRunAt: NEXT_RUN, awaitingActivation: false } }, null, 0),
  threadOf({ id: "thread-comum", kind: "run", title: "Planejar a viagem", situation: "awaiting_review" }, run({ id: "run-comum", threadId: "thread-comum", kind: "general-agent" }), 1),
  threadOf({ id: "routine-cancelada", title: "Rotina antiga", situation: "finished" }, run({ id: "run-cancelada", threadId: "routine-cancelada" }), 1),
  threadOf({ id: "agendada-rodando", title: "Pesquisar hotéis", situation: "reserved", schedule: { mode: "once", nextRunAt: NEXT_RUN, awaitingActivation: false } }, runningOnce, 1),
].map((thread) => threadSchema.parse(thread));

/** A tarefa que um agente criou ou editou aguarda a ativação (ADR 0081): sem próximo disparo; uma de cada modo e uma thread comum. */
const awaitingSchedule = (mode: "once" | "repeat") => ({ mode, nextRunAt: null, awaitingActivation: true });
const awaitingThreads = [
  threadOf({ id: "routine-diaria", title: "Leitura diária das notícias", schedule: awaitingSchedule("repeat") }, dailyRuns[1], 2),
  threadOf({ id: "agendada-voos", title: "Pesquisar voos para março", situation: "reserved", schedule: awaitingSchedule("once") }, null, 0),
  threadOf({ id: "thread-comum", kind: "run", title: "Planejar a viagem", situation: "awaiting_review" }, run({ id: "run-comum", threadId: "thread-comum", kind: "general-agent" }), 1),
].map((thread) => threadSchema.parse(thread));

/** A mesma lista depois de ativar a rotina: a outra continua aguardando. */
const activatedThreads = [
  threadSchema.parse({ ...awaitingThreads[0], schedule: { mode: "repeat", nextRunAt: NEXT_RUN, awaitingActivation: false } }),
  ...awaitingThreads.slice(1),
];

const awaitingDetail = {
  ...dailyDetail,
  schedule: { ...dailyDetail.schedule, nextRunAt: null, awaitingActivation: true },
};

export function threadScheduleFixtures(): Record<string, unknown> {
  return {
    "threads-schedule-awaiting": { items: awaitingThreads, nextCursor: null },
    "threads-schedule-activated": { items: activatedThreads, nextCursor: null },
    "thread-detail-schedule-awaiting": threadDetailSchema.parse(awaitingDetail),
    "threads-schedule-list": { items: threads, nextCursor: null },
    "thread-detail-schedule-repeat": threadDetailSchema.parse(dailyDetail),
    "thread-detail-schedule-once": threadDetailSchema.parse(onceDetail),
    "thread-detail-schedule-cancelled": threadDetailSchema.parse(cancelledDetail),
    "thread-detail-schedule-repeat-edited": threadDetailSchema.parse(editedDetail),
    "thread-detail-schedule-once-running": threadDetailSchema.parse(onceRunningDetail),
    /** A resposta do servidor ao gesto sobre a rotina cancelada: a mesma thread, em Aguardando revisão. */
    "thread-detail-cancelada-review": threadDetailSchema.parse({
      ...threads.find((thread) => thread.id === "routine-cancelada"),
      situation: "awaiting_review",
      runs: [run({ id: "run-cancelada", threadId: "routine-cancelada" })],
    }),
  };
}
