/**
 * Fixtures da tarefa agendada (ADR 0036, tickets 314 e 315): as saídas da regra dos horários de `@repo/timeline`
 * (`scheduleError`, `scheduleProblem`, `scheduleLabel`, `nextRuns`, `defaultSchedule`) e das funções do web (nomes de
 * status, "Tentativa n de 4", o agendamento editado e a frase de cada recusa), as respostas da API que o detalhe da
 * tarefa agendada e o da execução leem e o corpo que a criação e a edição mandam, validados pelos schemas do contrato.
 */
import {
  agentOptionsSchema,
  agentProfileSchema,
  agentTaskStatusSchema,
  createScheduledTaskInputSchema,
  requestSchema,
  scheduleSchema,
  scheduledTaskSchema,
  taskCardSchema,
  taskSchema,
} from "../../../packages/contracts/src/schemas";
import {
  MAX_ACTIVE_SCHEDULED_TASKS,
  SCHEDULED_LIMIT_CODE,
  SCHEDULED_RUN_MAX_ATTEMPTS,
} from "../../../packages/contracts/src/tasks/schedule";
import { defaultSchedule, nextRuns, scheduleError, scheduleLabel, scheduleProblem } from "../../../packages/timeline/src/schedule";
import { scheduledTaskFailure } from "../../../apps/web/src/components/task-detail/scheduled-task-failure";
import { ApiRequestError, type ApiFailureKind } from "../../../apps/web/src/lib/api/client-request";
import { agentProfileLabel } from "../../../apps/web/src/lib/tasks/agent-profile";
import { cardWhenLabel } from "../../../apps/web/src/lib/tasks/card-text";
import { taskKindCode } from "../../../apps/web/src/lib/tasks/task-facets";
import {
  editedSchedule,
  runDurationLabel,
  scheduledRunAttemptLabel,
  scheduledRunStatusName,
  scheduledTaskStatusName,
  switchedSchedule,
} from "../../../apps/web/src/lib/tasks/scheduled-task";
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
    problem: scheduleProblem(schedule, new Date(now)),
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
  // As horas contam sem parar a partir da data e da hora, atravessando os dias.
  ruleCase("a cada 5 horas na virada do dia", { frequency: "hourly", interval: 5, time: "07:00" }, "2026-09-15T00:00:00.000Z"),
  ruleCase("a cada 23 horas", { frequency: "hourly", interval: 23, time: "00:00" }),
  ruleCase("a cada 5 horas, no dia da data", { frequency: "hourly", interval: 5, time: "14:00", date: "2027-03-10" }),
  ruleCase("dias úteis", { frequency: "weekly" }),
  ruleCase("fim de semana", { frequency: "weekly", weekdays: 0b1000001 }),
  ruleCase("a cada 2 semanas", { frequency: "weekly", weekdays: 0b0001010, interval: 2, date: "2026-09-09" }),
  ruleCase("dia 31 de cada mês", { frequency: "monthly", monthDay: 31 }),
  ruleCase("a cada 2 meses", { frequency: "monthly", monthDay: 15, interval: 2 }),
  // A vez seguinte pode estar a anos daqui: os meses que não podem casar são pulados.
  ruleCase("a cada 30 meses, dia 31", { frequency: "monthly", interval: 30, monthDay: 31, date: "2026-02-01" }, "2028-08-31T12:00:00.000Z"),
  ruleCase("a cada 36 meses de fevereiro, dia 29", { frequency: "monthly", interval: 36, monthDay: 29, date: "2027-02-01" }),
  ruleCase("mensal que nunca cai", { frequency: "monthly", interval: 12, monthDay: 31, date: "2026-04-01" }),
  ruleCase("cron de 29 de fevereiro na virada do século", { mode: "cron", expression: "0 7 29 2 *" }, "2096-03-01T00:00:00.000Z"),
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
  ruleCase("intervalo acima do teto", { frequency: "hourly", interval: 24 }),
  ruleCase("semana sem dia", { frequency: "weekly", weekdays: 0 }),
  ruleCase("dia do mês fora", { frequency: "monthly", monthDay: 32 }),
  // Horário de verão: em Nova York o relógio pula de 02:00 para 03:00 em 8 mar 2026 e repete 01:00 em 1 nov 2026.
  ruleCase("hora pulada", { timeZone: NEW_YORK, time: "02:30", date: "2026-03-01" }, "2026-03-07T12:00:00.000Z"),
  ruleCase("hora repetida", { timeZone: NEW_YORK, time: "01:30", date: "2026-10-01" }, "2026-10-31T12:00:00.000Z"),
  ruleCase("de hora em hora na volta do relógio", { timeZone: NEW_YORK, frequency: "hourly", time: "00:00", date: "2026-10-01" }, "2026-11-01T03:00:00.000Z"),
  ruleCase("outro fuso, outro dia", { timeZone: "Asia/Tokyo", time: "00:30" }, "2026-09-14T15:00:00.000Z"),
  // O intervalo mínimo de 15 minutos: dentro do dia e da última hora de um dia para a primeira do seguinte.
  ruleCase("cron de 15 em 15 minutos", { mode: "cron", expression: "*/15 * * * *" }),
  ruleCase("cron de 10 em 10 minutos", { mode: "cron", expression: "*/10 * * * *" }),
  ruleCase("cron perto demais na virada do dia", { mode: "cron", expression: "0,50 0,23 * * *" }),
  ruleCase("cron perto na virada, sem dias seguidos", { mode: "cron", expression: "0,50 0,23 * * 1" }),
  ruleCase("cron perto na virada do mês", { mode: "cron", expression: "0,50 0,23 1,31 * *" }),
];

/** O agendamento com que o formulário abre, no fuso do aparelho. */
const defaultCases = [
  { now: NOW, timeZone: "America/Sao_Paulo" },
  { now: "2026-09-14T15:00:00.000Z", timeZone: "Asia/Tokyo" },
  { now: "2026-10-01T01:00:00.000Z", timeZone: "America/New_York" },
].map(({ now, timeZone }) => ({ now, timeZone, schedule: defaultSchedule(new Date(now), timeZone) }));

/** O editor sobre um agendamento gravado: a mudança vale no fuso do aparelho, e a desfeita volta ao gravado. */
function editCase(name: string, current: ScheduleInput, patch: ScheduleInput) {
  const timeZone = "Asia/Tokyo";
  const draft = { ...base, ...current };
  return { name, saved: base, current: draft, patch, timeZone, result: editedSchedule(base, draft, patch, timeZone) };
}

const editCases = [
  editCase("mudar a hora leva o fuso do aparelho", {}, { time: "08:30" }),
  editCase("mudar o tipo leva o fuso do aparelho", {}, { mode: "cron" }),
  editCase("desfazer a mudança volta ao gravado", { time: "08:30", timeZone: "Asia/Tokyo" }, { time: "07:00" }),
  editCase("escolher o que já estava não muda nada", {}, { frequency: "daily" }),
];

/** A troca de tipo ou de frequência: o número escondido que não vale volta ao padrão. */
function switchCase(name: string, input: ScheduleInput, patch: Parameters<typeof switchedSchedule>[1]) {
  const current = { ...base, date: "2026-09-07", ...input };
  return { name, current, patch, result: { ...current, ...switchedSchedule(current, patch) } };
}

const switchCases = [
  switchCase("intervalo vazio some com o campo", { interval: 0 }, { mode: "cron" }),
  switchCase("intervalo válido fica", { interval: 3 }, { mode: "once" }),
  switchCase("intervalo vazio continua à vista na repetição", { interval: 0 }, { frequency: "weekly" }),
  switchCase("dia do mês vazio some com o campo", { frequency: "monthly", monthDay: 0 }, { frequency: "daily" }),
  switchCase("dia do mês fora some com o modo", { frequency: "monthly", monthDay: 99 }, { mode: "cron" }),
  switchCase("dia do mês válido fica", { frequency: "monthly", monthDay: 15 }, { frequency: "daily" }),
  switchCase("dia do mês inválido continua à vista no mensal", { monthDay: 0 }, { frequency: "monthly" }),
  switchCase("sem data legível, o dia 1", { monthDay: 0, date: "" }, { mode: "once" }),
];

const attemptCases =Array.from({ length: SCHEDULED_RUN_MAX_ATTEMPTS }, (_, index) => ({
  attempt: index + 1,
  label: scheduledRunAttemptLabel(index + 1),
}));

/** Quanto uma execução durou, em torno das viradas de arredondamento, e a que não começou ou não terminou. */
const durationCases = [
  ...[0, 41_600, 59_499, 59_500, 60_000, 90_000, 190_000, 3_600_000]
    .map((elapsed) => [NOW, new Date(Date.parse(NOW) + elapsed).toISOString()] as const),
  [NOW, null] as const,
  [null, NOW] as const,
].map(([startedAt, finishedAt]) => ({
  startedAt,
  finishedAt,
  label: runDurationLabel(startedAt ?? undefined, finishedAt ?? undefined),
}));

const refusal = (kind: ApiFailureKind, status: number, code?: string) =>
  new ApiRequestError(kind, status, "POST", "/api/requests/scheduled", code);

/** Cada recusa da API ao gravar e a frase que o web mostra, na criação e na edição. */
const failureCases = (
  [
    { name: "teto de 20", status: 409, code: SCHEDULED_LIMIT_CODE, cause: refusal("conflict", 409, SCHEDULED_LIMIT_CODE) },
    { name: "envio em andamento", status: 409, code: null, cause: refusal("conflict", 409) },
    { name: "sem permissão", status: 403, code: null, cause: refusal("forbidden", 403) },
    { name: "já não existe", status: 404, code: null, cause: refusal("not_found", 404) },
    { name: "entrada recusada", status: 400, code: null, cause: refusal("invalid_input", 400) },
    { name: "chave reaproveitada", status: 422, code: null, cause: refusal("invalid_input", 422) },
    { name: "erro do servidor", status: 500, code: null, cause: new Error("500") },
  ] as const
).map(({ name, status, code, cause }) => ({
  name,
  status,
  code,
  create: scheduledTaskFailure(cause, "create"),
  edit: scheduledTaskFailure(cause, "edit"),
}));

/** O que o detalhe escreve como tipo da agendada e da execução. */
const KIND_CODES = (["cron", "cron_run"] as const).map((kind) => ({ kind, code: taskKindCode(kind) }));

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
  attempt: 2,
});

const FAILED_RUN = {
  id: "run-failed", status: "failed", attempt: 1, startedAt: "2026-09-13T10:00:00.000Z", finishedAt: "2026-09-13T10:03:10.000Z",
};

/**
 * Como a API as manda, da mais nova para a mais antiga; a que não tem começo entra pela criação. As telas não as
 * reordenam.
 */
const runs = [
  { id: "run-new", status: "completed", attempt: 2, startedAt: "2026-09-14T10:00:00.000Z", finishedAt: "2026-09-14T10:00:42.000Z" },
  { id: "run-nostart", status: "cancelled", attempt: 1 },
  FAILED_RUN,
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
    "schedule-kind-codes": { cases: KIND_CODES },
    "schedule-cards": { now: NOW, cards, when: cards.map((item) => ({ id: item.id, when: cardWhenLabel(item, new Date(NOW)) })) },
    "task-detail-scheduled": scheduledTask,
    "task-detail-scheduled-run": scheduledRunTask,
    "scheduled-task": scheduled({}),
    "scheduled-task-new": scheduled({ status: "preparing", runs: [] }),
    "scheduled-task-running": scheduled({ status: "running", runs: [OPEN_RUN, ...runs] }),
    // A de uma única vez que já disparou: sem próximo horário.
    "scheduled-task-ended": scheduled({ status: "completed", schedule: { ...base, mode: "once" }, nextRunAt: undefined }),
    // A de uma única vez que falhou e aguarda a nova tentativa: na fila e sem próximo horário.
    "scheduled-task-retrying": scheduled({ status: "queued", schedule: { ...base, mode: "once" }, nextRunAt: undefined, runs: [FAILED_RUN] }),
    "task-detail-scheduled-ended": task({ ...scheduledTask, status: "completed", schedule: { ...base, mode: "once" } }),
    "schedule-defaults": { cases: defaultCases },
    "schedule-edits": { cases: editCases },
    "schedule-switches": { cases: switchCases },
    "schedule-attempts": { cases: attemptCases },
    "schedule-durations": { cases: durationCases },
    "scheduled-failures": { cases: failureCases },
    // O corpo da criação e o da edição de uma tarefa agendada, como o contrato o aceita.
    "scheduled-task-create-body": createScheduledTaskInputSchema.parse({
      name: "Revisão da sexta",
      description: "Revise o que ficou aberto na semana.",
      schedule: defaultSchedule(new Date(NOW), "America/Sao_Paulo"),
    }),
    "scheduled-task-update-body": createScheduledTaskInputSchema.parse({
      name: "Resumo da tarde",
      description: INSTRUCTION,
      projectId: AGENT_SKILLS_PROJECT.id,
      schedule: base,
    }),
    // Com um perfil de agente escolhido (ADR 0038): a criação o manda, a edição o mantém e a leitura o devolve.
    "scheduled-task-create-body-agent": createScheduledTaskInputSchema.parse({
      name: "Revisão da sexta",
      description: "Revise o que ficou aberto na semana.",
      agent: "refeicoes",
      schedule: defaultSchedule(new Date(NOW), "America/Sao_Paulo"),
    }),
    "scheduled-task-update-body-agent": createScheduledTaskInputSchema.parse({
      name: "Resumo da tarde",
      description: INSTRUCTION,
      projectId: AGENT_SKILLS_PROJECT.id,
      agent: "email",
      schedule: base,
    }),
    "task-detail-scheduled-agent": task({ ...scheduledTask, agent: "email" }),
    "scheduled-task-agent": scheduled({ agent: "email" }),
    // Os perfis que a API lista: o dono recebe também os só dele (e-mail, WhatsApp), e ela os manda na ordem das telas.
    "agent-options-owner": agentOptionsSchema.parse({
      agents: [
        { name: "entidades", label: "Entidades" },
        { name: "refeicoes", label: "Refeições" },
        { name: "email", label: "E-mail e treinos" },
        { name: "whatsapp", label: "WhatsApp" },
        { name: "geral", label: "Geral" },
      ],
    }),
    "agent-options-member": agentOptionsSchema.parse({
      agents: [
        { name: "entidades", label: "Entidades" },
        { name: "refeicoes", label: "Refeições" },
        { name: "geral", label: "Geral" },
      ],
    }),
    "agent-profile-labels": { labels: Object.fromEntries(agentProfileSchema.options.map((name) => [name, agentProfileLabel(name)])) },
    "scheduled-task-created": { taskId: "task-new" },
    // As recusas 409: o teto de tarefas ativas traz o `code`; o envio ainda em andamento, não.
    "scheduled-limit-conflict": {
      error: `Você já tem ${MAX_ACTIVE_SCHEDULED_TASKS} tarefas agendadas ativas, o máximo permitido.`,
      code: SCHEDULED_LIMIT_CODE,
    },
    "scheduled-pending-conflict": { error: "Este envio ainda está em andamento." },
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
