/**
 * Fixtures da tarefa agendada (ADR 0035, ticket 314): as saídas da regra dos horários de `@repo/timeline`
 * (`scheduleError`, `scheduleLabel`, `nextRuns`) e dos nomes de status do web, e as respostas da API que o detalhe da
 * tarefa agendada e o da execução leem, validadas pelos schemas do contrato.
 */
import {
  agentTaskStatusSchema,
  requestSchema,
  scheduleSchema,
  scheduledTaskSchema,
  taskCardSchema,
  taskSchema,
} from "../../../packages/contracts/src/schemas";
import { nextRuns, scheduleError, scheduleLabel } from "../../../packages/timeline/src/schedule";
import { cardWhenLabel } from "../../../apps/web/src/lib/tasks/card-text";
import { scheduledRunStatusName, scheduledTaskStatusName } from "../../../apps/web/src/lib/tasks/scheduled-task";
import { AGENT_SKILLS_PROJECT, PERSONAL_PROJECT } from "./project";
import { NOW } from "./tasks";

const base = scheduleSchema.parse({
  mode: "repeat",
  date: "2026-09-01",
  time: "07:00",
  frequency: "daily",
  interval: 1,
  weekdays: 0b0111110,
  monthDay: 1,
  expression: "0 7 * * 1-5",
  timeZone: "America/Sao_Paulo",
});

type ScheduleInput = Partial<typeof base>;

/** Um caso da regra: o agendamento, o instante de partida e o que o TS responde. */
function ruleCase(name: string, input: ScheduleInput, now: string = NOW) {
  const schedule = { ...base, ...input };
  const error = scheduleError(schedule);
  return {
    name,
    schedule,
    now,
    error,
    // Com a data ilegível a frase não é mostrada em lugar nenhum.
    label: error === "Informe a data." ? null : scheduleLabel(schedule),
    next: nextRuns(schedule, new Date(now), 4).map((run) => run.toISOString()),
  };
}

const NEW_YORK = "America/New_York";

const ruleCases = [
  ruleCase("todo dia", {}),
  ruleCase("a cada 3 dias", { interval: 3 }),
  ruleCase("a cada hora", { frequency: "hourly", time: "00:15" }),
  ruleCase("a cada 5 horas", { frequency: "hourly", interval: 5, time: "07:30" }),
  ruleCase("dias úteis", { frequency: "weekly" }),
  ruleCase("fim de semana", { frequency: "weekly", weekdays: 0b1000001 }),
  ruleCase("a cada 2 semanas", { frequency: "weekly", weekdays: 0b0001010, interval: 2, date: "2026-09-09" }),
  ruleCase("dia 31 de cada mês", { frequency: "monthly", monthDay: 31 }),
  ruleCase("a cada 2 meses", { frequency: "monthly", monthDay: 15, interval: 2 }),
  ruleCase("começa no futuro", { date: "2027-03-10" }),
  ruleCase("uma vez, pela frente", { mode: "once", date: "2026-09-20", time: "18:45" }),
  ruleCase("uma vez, já passou", { mode: "once", date: "2026-09-01" }),
  ruleCase("cron de dias úteis", { mode: "cron" }),
  ruleCase("cron com passo e lista", { mode: "cron", expression: "  */20 8-9,18 * * *  " }),
  ruleCase("cron a partir de um minuto", { mode: "cron", expression: "5/25 12 * * *" }),
  ruleCase("cron com dia do mês e da semana", { mode: "cron", expression: "0 9 1,15 * 1" }),
  ruleCase("cron com domingo escrito 7", { mode: "cron", expression: "0 9 * * 7" }),
  ruleCase("cron de 29 de fevereiro", { mode: "cron", expression: "0 0 29 2 *" }),
  ruleCase("cron que nunca cai", { mode: "cron", expression: "0 0 30 2 *" }),
  ruleCase("cron com quatro campos", { mode: "cron", expression: "0 7 * *" }),
  ruleCase("cron fora da faixa", { mode: "cron", expression: "60 7 * * *" }),
  ruleCase("cron com passo zero", { mode: "cron", expression: "*/0 7 * * *" }),
  ruleCase("cron com intervalo invertido", { mode: "cron", expression: "0 9-8 * * *" }),
  ruleCase("fuso inválido", { timeZone: "Marte/Olimpo" }),
  ruleCase("hora inválida", { time: "24:00" }),
  ruleCase("data que não existe", { date: "2026-02-30" }),
  ruleCase("intervalo zero", { interval: 0 }),
  ruleCase("intervalo quebrado", { interval: 1.5 }),
  ruleCase("intervalo acima do teto", { frequency: "hourly", interval: 24 }),
  ruleCase("semana sem dia", { frequency: "weekly", weekdays: 0 }),
  ruleCase("dia do mês fora", { frequency: "monthly", monthDay: 32 }),
  // Horário de verão: em Nova York o relógio pula de 02:00 para 03:00 em 8 mar 2026 e repete 01:00 em 1 nov 2026.
  ruleCase("hora pulada", { timeZone: NEW_YORK, time: "02:30", date: "2026-03-01" }, "2026-03-07T12:00:00.000Z"),
  ruleCase("hora repetida", { timeZone: NEW_YORK, time: "01:30", date: "2026-10-01" }, "2026-10-31T12:00:00.000Z"),
  ruleCase("de hora em hora na volta do relógio", { timeZone: NEW_YORK, frequency: "hourly", time: "00:00", date: "2026-10-01" }, "2026-11-01T03:00:00.000Z"),
  ruleCase("outro fuso, outro dia", { timeZone: "Asia/Tokyo", time: "00:30" }, "2026-09-14T15:00:00.000Z"),
];

const STATUS_NAMES = agentTaskStatusSchema.options.map((status) => ({
  status,
  task: scheduledTaskStatusName(status),
  run: scheduledRunStatusName(status),
}));

type CardInput = Record<string, unknown> & { id: string; name: string };

const shape = {
  actor: "agent",
  kind: "cron",
  priority: "medium",
  description: "",
  project: PERSONAL_PROJECT,
  longRunning: false,
  notifyOffsetsMinutes: [],
  tags: [],
  artifactTypes: [],
  revision: 1,
  createdAt: "2026-09-01T12:00:00.000Z",
  updatedAt: "2026-09-01T12:00:00.000Z",
};

const card = (input: CardInput) => taskCardSchema.parse({ ...shape, ...input });

/** Um cartão de tarefa agendada por status, com e sem início, e o "quando" que o web escreve nele. */
const cards = agentTaskStatusSchema.options.flatMap((status) => [
  card({ id: `agendada-${status}`, name: `Agendada ${status}`, status, schedule: base }),
  card({ id: `agendada-${status}-rodou`, name: `Agendada ${status}`, status, schedule: base, startedAt: "2026-09-14T14:48:00.000Z" }),
]);

const task = (input: CardInput) => taskSchema.parse({ ...shape, artifacts: [], subtaskIds: [], requests: [], ...input });

const INSTRUCTION = "Resuma os e-mails que chegaram desde ontem.";

const scheduledTask = task({
  id: "task-cron",
  name: "Resumo da manhã",
  status: "queued",
  description: INSTRUCTION,
  project: AGENT_SKILLS_PROJECT,
  schedule: base,
  subtaskIds: ["run-new", "run-failed"],
});

const scheduledRunTask = task({
  id: "run-new",
  kind: "cron_run",
  name: "Resumo da manhã",
  status: "completed",
  description: INSTRUCTION,
  project: AGENT_SKILLS_PROJECT,
  parentTaskId: "task-cron",
  startedAt: "2026-09-14T10:00:00.000Z",
  finishedAt: "2026-09-14T10:00:42.000Z",
  attempt: 1,
});

/** As execuções fora de ordem de propósito: a tela as mostra da mais recente para a mais antiga. */
const runs = [
  { id: "run-failed", status: "failed", attempt: 1, startedAt: "2026-09-13T10:00:00.000Z", finishedAt: "2026-09-13T10:03:10.000Z" },
  { id: "run-new", status: "completed", attempt: 1, startedAt: "2026-09-14T10:00:00.000Z", finishedAt: "2026-09-14T10:00:42.000Z" },
  { id: "run-nostart", status: "cancelled", attempt: 1 },
];

const OPEN_RUN = { id: "run-open", status: "running", attempt: 1, startedAt: "2026-09-14T14:59:00.000Z" };

function scheduled(input: Record<string, unknown>) {
  return scheduledTaskSchema.parse({
    ...shape,
    id: "task-cron",
    name: "Resumo da manhã",
    status: "queued",
    description: INSTRUCTION,
    project: AGENT_SKILLS_PROJECT,
    schedule: base,
    nextRunAt: "2026-09-15T10:00:00.000Z",
    runs,
    ...input,
  });
}

function runRequest(input: Record<string, unknown>) {
  return requestSchema.parse({
    id: "run-new",
    kind: "cron_run",
    route: "steps",
    status: "completed",
    title: "Resumo da manhã",
    text: INSTRUCTION,
    project: AGENT_SKILLS_PROJECT,
    createdAt: "2026-09-14T10:00:00.000Z",
    updatedAt: "2026-09-14T10:00:42.000Z",
    steps: [],
    entities: [],
    ...input,
  });
}

const answer = "Chegaram **dois** e-mails que pedem resposta.";

export function scheduledTaskFixtures(): Record<string, unknown> {
  return {
    "schedule-rule": { cases: ruleCases },
    "schedule-status-names": { names: STATUS_NAMES },
    "schedule-cards": { now: NOW, cards, when: cards.map((item) => ({ id: item.id, when: cardWhenLabel(item, new Date(NOW)) })) },
    "task-detail-scheduled": scheduledTask,
    "task-detail-scheduled-run": scheduledRunTask,
    "scheduled-task": scheduled({}),
    "scheduled-task-new": scheduled({ status: "preparing", runs: [] }),
    "scheduled-task-running": scheduled({ status: "running", runs: [OPEN_RUN, ...runs] }),
    // A de uma única vez que já disparou: sem próximo horário.
    "scheduled-task-ended": scheduled({ status: "completed", schedule: { ...base, mode: "once" }, nextRunAt: undefined }),
    "task-list-scheduled-waiting": [card({ id: "task-cron", name: "Resumo da manhã", status: "queued", schedule: base })],
    "task-list-scheduled-running": [card({ id: "task-cron", name: "Resumo da manhã", status: "running", schedule: base })],
    "scheduled-run-started": { runId: "run-open" },
    "request-scheduled-run": runRequest({
      message: answer,
      steps: [
        {
          id: "s1",
          agent: "query",
          label: "Consultar a agenda",
          status: "completed",
          result: { columns: ["Nome", "Dia"], rows: [["Reunião", "2026-09-14"]], truncated: false },
        },
      ],
      entities: [
        { kind: "artifact", id: "art-1", name: "Resumo de segunda", artifactType: "text", operation: "create", linkedTo: [] },
        { kind: "task", id: "task-1", name: "Responder o contador", operation: "create", linkedTo: [] },
      ],
    }),
    "request-scheduled-run-running": runRequest({ status: "running", progress: "Lendo os e-mails…", updatedAt: "2026-09-14T10:00:10.000Z" }),
    "request-scheduled-run-cancelled": runRequest({ status: "cancelled" }),
    "request-scheduled-run-failed": runRequest({ status: "failed", errorCode: "internal", message: "Não cheguei ao fim." }),
  };
}
