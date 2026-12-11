import { expect, test } from "vitest";
import { artifactSchema, createArtifactRequestSchema, createProjectInputSchema, createRecurrenceInputSchema, createTaskInputSchema, deployLogAppendResultSchema, deployLogChunkInputSchema, deployRunReportResultSchema, deployRunSnapshotSchema, deployStepLogReadSchema, projectSchema, requestSchema, setTaskSituationInputSchema, sleepNightInputSchema, sleepNightResultSchema, taskCardSchema, taskSchema, transcriptionDeliveryInputSchema, transcriptionLeaseInputSchema, updateArtifactRequestSchema, updateProjectInputSchema, updateTaskInputSchema } from "./schemas";

const food = {
  description: "arroz", items: [],
  totals: { totalCaloriesKcal: 0, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 },
};

test.each(["pending", "completed", "failed"])("food DTO accepts the %s generation state", (status) => {
  const artifact = {
    id: "artifact", name: "Almoço", type: "food", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
    createdAt: "2026-01-01", updatedAt: "2026-01-01",
    data: { ...food, generation: { status }, ...(status === "completed" ? { nutritionSource: "model-estimate" } : {}) },
  };
  expect(artifactSchema.parse(artifact)).toEqual(artifact);
});

test("food generation contract remains strict and a food without generation is valid", () => {
  const base = { id: "artifact", name: "Almoço", type: "food", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
    createdAt: "", updatedAt: "", data: food };
  expect(artifactSchema.safeParse(base).success).toBe(true);
  expect(artifactSchema.safeParse({ ...base, data: { ...food, generation: { status: "invented" } } }).success).toBe(false);
  expect(artifactSchema.safeParse({ ...base, data: { ...food, nutritionSource: "catalog" } }).success).toBe(false);
});

test("a training artifact accepts walking as a cardio workout", () => {
  const artifact = {
    id: "artifact", name: "Caminhada", type: "training", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
    createdAt: "2026-01-01", updatedAt: "2026-01-01",
    data: {
      workouts: [
        {
          id: "workout",
          workoutCode: "walking",
          workoutName: "Caminhada",
          calories: 100,
          duration: 120,
          pace: 5,
          distance: 24,
        },
      ],
      caloriesBurned: 100,
    },
  };
  expect(artifactSchema.parse(artifact)).toEqual(artifact);
});

// Nome antigo citado de proposito: este arquivo esta na lista de excecoes da varredura de residuos.
const VELHO = "event";
const nomeAntigo = (campo: string) => campo.replace("task", VELHO).replace("Task", VELHO[0].toUpperCase() + VELHO.slice(1));

test("the task input schemas take the main task and the subtasks", () => {
  expect(createTaskInputSchema.safeParse({ parentTaskId: "t1", subtaskIds: ["t2"] }).success).toBe(true);
  expect(updateTaskInputSchema.safeParse({ taskId: "t1", expectedRevision: 1, parentTaskId: null, subtaskIds: [] }).success).toBe(true);
  expect(createTaskInputSchema.safeParse({ parentTaskId: ["t1"] }).success).toBe(false);
});

// A sequencia entre tarefas saiu: nem os nomes dela nem os antigos, de evento, passam.
test.each(["previousTaskIds", "nextTaskIds"])("the task input schemas refuse %s and its old name", (field) => {
  expect(createTaskInputSchema.safeParse({ [field]: ["t1"] }).success).toBe(false);
  expect(createTaskInputSchema.safeParse({ [nomeAntigo(field)]: ["t1"] }).success).toBe(false);
  expect(updateTaskInputSchema.safeParse({ taskId: "t1", expectedRevision: 1, [field]: [] }).success).toBe(false);
  expect(updateTaskInputSchema.safeParse({ taskId: "t1", expectedRevision: 1, [nomeAntigo(field)]: [] }).success).toBe(false);
});

test("the update schema identifies the task by taskId, not by its old name", () => {
  expect(updateTaskInputSchema.safeParse({ [nomeAntigo("taskId")]: "t1", expectedRevision: 1 }).success).toBe(false);
});

const card = {
  id: "task", actor: "human", kind: "common", status: "todo", priority: "medium", name: "Ler", description: "",
  project: { id: "project", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null }, longRunning: false, notifyOffsetsMinutes: [], tags: [],
  artifactTypes: [], revision: 1, createdAt: "2026-01-01", updatedAt: "2026-01-01",
};

test("a task card carries its project, and a card without one is refused", () => {
  expect(taskCardSchema.parse(card)).toEqual(card);
  const { project: _project, ...withoutProject } = card;
  expect(taskCardSchema.safeParse(withoutProject).success).toBe(false);
  expect(taskCardSchema.safeParse({ ...card, project: { id: "project", name: "diario" } }).success).toBe(false);
  expect(projectSchema.parse({ ...card.project, glyph: "knot", color: "teal" })).toEqual({
    ...card.project,
    glyph: "knot",
    color: "teal",
  });
});

test("the glyph and the color are ids of the server's catalog: the contract lists none of them", () => {
  // Um glifo ou uma cor que uma migration acrescente depois vale sem mudar o contrato (ADR 0034).
  const added = { ...card.project, glyph: "glifo_novo", color: "cor_nova" };
  expect(projectSchema.parse(added)).toEqual(added);
  expect(updateProjectInputSchema.safeParse({ glyph: "glifo_novo", color: "cor_nova" }).success).toBe(true);
  for (const invalid of ["", 7]) {
    expect(projectSchema.safeParse({ ...card.project, glyph: invalid }).success).toBe(false);
    expect(projectSchema.safeParse({ ...card.project, color: invalid }).success).toBe(false);
    expect(updateProjectInputSchema.safeParse({ glyph: invalid }).success).toBe(false);
    expect(updateProjectInputSchema.safeParse({ color: invalid }).success).toBe(false);
  }
});

test("updateProjectInputSchema accepts partial appearance or description updates and rejects an empty body", () => {
  expect(updateProjectInputSchema.safeParse({ description: "Nova" }).success).toBe(true);
  expect(updateProjectInputSchema.safeParse({ glyph: "knot", color: "teal" }).success).toBe(true);
  expect(updateProjectInputSchema.safeParse({ glyph: "rocket", color: "blue" }).success).toBe(true);
  expect(updateProjectInputSchema.safeParse({ glyph: "terminal" }).success).toBe(true);
  expect(updateProjectInputSchema.safeParse({ glyph: null, color: null }).success).toBe(true);
  expect(updateProjectInputSchema.safeParse({}).success).toBe(false);
});

test("a request carries its project, and a request without one is refused", () => {
  const request = {
    id: "request", kind: "request", route: "steps", status: "queued", title: "Almocei", project: card.project,
    createdAt: "2026-01-01", updatedAt: "2026-01-01", steps: [], entities: [],
  };
  expect(requestSchema.parse(request)).toEqual(request);
  const { project: _project, ...withoutProject } = request;
  expect(requestSchema.safeParse(withoutProject).success).toBe(false);
});

test("the task input schemas take the project: a string on create, a string or null on update", () => {
  expect(createTaskInputSchema.safeParse({ projectId: "p1" }).success).toBe(true);
  expect(createTaskInputSchema.safeParse({ projectId: null }).success).toBe(false);
  expect(updateTaskInputSchema.safeParse({ taskId: "t1", expectedRevision: 1, projectId: "p1" }).success).toBe(true);
  expect(updateTaskInputSchema.safeParse({ taskId: "t1", expectedRevision: 1, projectId: null }).success).toBe(true);
  expect(updateTaskInputSchema.safeParse({ taskId: "t1", expectedRevision: 1, projectId: 3 }).success).toBe(false);
});

test("the series template takes the project of the series", () => {
  expect(createRecurrenceInputSchema.shape.template.safeParse({ name: "Correr", projectId: "p1" }).success).toBe(true);
});

test("the new project takes only a name", () => {
  expect(createProjectInputSchema.safeParse({ name: "braid" }).success).toBe(true);
  expect(createProjectInputSchema.safeParse({ name: "braid", personal: true }).success).toBe(false);
  expect(createProjectInputSchema.safeParse({}).success).toBe(false);
});

test("a chat request carries its turns in order, and a card of kind chat passes", () => {
  const chat = {
    id: "chat-1", kind: "chat", route: "steps", status: "queued", title: "Almocei", project: card.project,
    createdAt: "2026-01-01", updatedAt: "2026-01-01", text: "segunda", steps: [], entities: [], turnId: "m2",
    turns: [
      { id: "m1", route: "steps", status: "completed", text: "primeira", createdAt: "2026-01-01", finishedAt: "2026-01-01", steps: [], entities: [], message: "feito" },
      { id: "m2", route: "steps", status: "queued", text: "segunda", createdAt: "2026-01-01", steps: [], entities: [] },
    ],
  };
  expect(requestSchema.parse(chat)).toEqual(chat);
  expect(requestSchema.safeParse({ ...chat, turns: [{ ...chat.turns[0], extra: 1 }] }).success).toBe(false);
  expect(taskCardSchema.parse({ ...card, actor: "agent", kind: "chat", status: "running" }).kind).toBe("chat");
  // Uma conversa com o Hermes diz que e dele; o valor so pode ser `true`.
  expect(taskCardSchema.parse({ ...card, actor: "agent", kind: "chat", status: "running", hermes: true }).hermes).toBe(true);
  expect(taskCardSchema.safeParse({ ...card, actor: "agent", kind: "chat", status: "running", hermes: false }).success).toBe(false);
});

const agentCard = { ...card, actor: "agent", kind: "request", status: "completed" };

test("a finished agent request carries its situation, and only the three values are known", () => {
  for (const situation of ["to_review", "reviewed", "bookmarked"]) {
    expect(taskCardSchema.parse({ ...agentCard, situation })).toEqual({ ...agentCard, situation });
  }
  expect(taskCardSchema.safeParse({ ...agentCard, situation: "archived" }).success).toBe(false);
  expect(taskCardSchema.parse(agentCard)).toEqual(agentCard);
});

test("a situation on a person's task, a step, a scheduled run or an open request is refused", () => {
  expect(taskCardSchema.safeParse({ ...card, status: "done", situation: "reviewed" }).success).toBe(false);
  expect(taskCardSchema.safeParse({ ...agentCard, kind: "step", situation: "reviewed" }).success).toBe(false);
  expect(taskCardSchema.safeParse({ ...agentCard, kind: "cron", situation: "reviewed" }).success).toBe(false);
  expect(taskCardSchema.safeParse({ ...agentCard, kind: "cron_run", situation: "reviewed" }).success).toBe(false);
  expect(taskCardSchema.safeParse({ ...agentCard, status: "running", situation: "reviewed" }).success).toBe(false);
});

test("a scheduled run is a task card of its own kind", () => {
  expect(taskCardSchema.parse({ ...agentCard, kind: "cron_run", parentTaskId: "agendada" }).kind).toBe("cron_run");
});

test("the task detail and the request carry the situation too", () => {
  const task = { ...agentCard, situation: "to_review", artifacts: [], subtaskIds: [], requests: [] };
  expect(taskSchema.parse(task)).toEqual(task);
  const request = {
    id: "request", kind: "request", route: "steps", status: "completed", situation: "to_review", title: "Almocei",
    project: card.project, createdAt: "2026-01-01", updatedAt: "2026-01-01", steps: [], entities: [],
  };
  expect(requestSchema.parse(request)).toEqual(request);
  expect(requestSchema.safeParse({ ...request, situation: "archived" }).success).toBe(false);
});

test("the situation body takes one of the three values and nothing else", () => {
  expect(setTaskSituationInputSchema.safeParse({ situation: "bookmarked" }).success).toBe(true);
  expect(setTaskSituationInputSchema.safeParse({ situation: "archived" }).success).toBe(false);
  expect(setTaskSituationInputSchema.safeParse({ situation: "reviewed", expectedRevision: 1 }).success).toBe(false);
  expect(setTaskSituationInputSchema.safeParse({}).success).toBe(false);
});

const choice = { provider: "anthropic", model: "claude-opus-5-5", effort: "high" };

test("an agent card passes with and without the model choice of its request", () => {
  expect(taskCardSchema.parse(agentCard)).toEqual(agentCard);
  expect(taskCardSchema.parse({ ...agentCard, model: choice })).toEqual({ ...agentCard, model: choice });
});

test("the model choice on a card must be a whole choice", () => {
  expect(taskCardSchema.safeParse({ ...agentCard, model: { provider: "anthropic" } }).success).toBe(false);
  expect(taskCardSchema.safeParse({ ...agentCard, model: { ...choice, provider: "google" } }).success).toBe(false);
});

const savedContentCard = (kind: string, status: string) => ({
  id: "t1", actor: "agent", kind, status, priority: "medium", name: "Guardar", description: "", project: card.project, longRunning: false,
  notifyOffsetsMinutes: [], tags: [], artifactTypes: [], revision: 1, createdAt: "2026-11-26T12:00:00Z", updatedAt: "2026-11-26T12:00:00Z",
});

test.each([
  ["save_content", "completed"],
  ["save_content_with_transcription", "awaiting_transcription"],
  ["save_content_with_transcription", "running"],
  ["request", "awaiting_transcription"],
])("a task card accepts the agent kind %s with the status %s", (kind, status) => {
  expect(taskCardSchema.safeParse(savedContentCard(kind, status)).success).toBe(true);
});

test("a task card refuses a kind or a status that no set has", () => {
  expect(taskCardSchema.safeParse(savedContentCard("save_page", "completed")).success).toBe(false);
  expect(taskCardSchema.safeParse(savedContentCard("save_content", "transcribing")).success).toBe(false);
});

test("the request list accepts the saved content and the awaiting transcription status", () => {
  const request = {
    id: "r1", kind: "save_content_with_transcription", route: "steps", status: "awaiting_transcription", title: "Vídeo", project: card.project,
    createdAt: "2026-11-26T12:00:00Z", updatedAt: "2026-11-26T12:00:00Z", steps: [], entities: [],
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(requestSchema.safeParse({ ...request, kind: "save_content", status: "completed" }).success).toBe(true);
});

const transcriptionResult = {
  video: { title: "Entrevista", channel: "Canal", durationSeconds: 3600, description: "Links", chapters: [{ startSeconds: 0, title: "Abertura" }] },
  source: "whisper",
  segments: [{ startSeconds: 0, endSeconds: 4.2, speaker: "Falante 1", text: "Olá." }],
  hotMoments: [{ startSeconds: 600, endSeconds: 660, score: 0.9 }],
  comments: [{ author: "ana", text: "Ótimo", likes: 3, publishedAt: "2026-11-20T10:00:00Z" }],
};

test("a transcription delivery carries either the result or a closed failure code", () => {
  const base = { requestId: "r1", leaseToken: "t" };
  expect(transcriptionDeliveryInputSchema.safeParse({ ...base, outcome: "completed", result: transcriptionResult }).success).toBe(true);
  expect(transcriptionDeliveryInputSchema.safeParse({ ...base, outcome: "failed", code: "no_audio" }).success).toBe(true);
  expect(transcriptionDeliveryInputSchema.safeParse({ ...base, outcome: "failed", code: "yt-dlp: ERROR boom" }).success).toBe(false);
  expect(transcriptionDeliveryInputSchema.safeParse({ ...base, outcome: "failed" }).success).toBe(false);
  expect(transcriptionDeliveryInputSchema.safeParse({ ...base, outcome: "completed", code: "failed" }).success).toBe(false);
});

test("a transcription delivery takes at most 50 comments", () => {
  const comments = Array.from({ length: 51 }, () => transcriptionResult.comments[0]);
  const delivery = { requestId: "r1", leaseToken: "t", outcome: "completed", result: { ...transcriptionResult, comments } };
  expect(transcriptionDeliveryInputSchema.safeParse(delivery).success).toBe(false);
});

test("the lease renewal takes a known stage and a percentage from 0 to 100", () => {
  const base = { requestId: "r1", leaseToken: "t" };
  expect(transcriptionLeaseInputSchema.safeParse({ ...base, stage: "download", percent: 40 }).success).toBe(true);
  expect(transcriptionLeaseInputSchema.safeParse({ ...base, stage: "download", percent: 140 }).success).toBe(false);
  expect(transcriptionLeaseInputSchema.safeParse({ ...base, stage: "dancing", percent: 40 }).success).toBe(false);
});

test.each(["news", "email_summary", "whatsapp_summary", "youtube_transcript"] as const)("a %s artifact carries the data of a text, on read, create and update", (type) => {
  const artifact = { id: "artifact", name: "Resumo", type, schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
    createdAt: "", updatedAt: "", data: { body: "# Título\n\ntexto" } };
  expect(artifactSchema.parse(artifact)).toEqual(artifact);
  expect(artifactSchema.safeParse({ ...artifact, data: { description: "não é texto" } }).success).toBe(false);

  expect(createArtifactRequestSchema.safeParse({ type, data: { body: "texto" }, tags: ["leitura"] }).success).toBe(true);
  expect(createArtifactRequestSchema.safeParse({ type }).success).toBe(false);
  expect(updateArtifactRequestSchema.safeParse({ expectedRevision: 1, type, data: { body: "texto novo" } }).success).toBe(true);
});

test("an artifact created without a type is still a text, and an unknown type is refused", () => {
  expect(createArtifactRequestSchema.safeParse({ data: { body: "nota" } }).success).toBe(true);
  expect(createArtifactRequestSchema.safeParse({ type: "podcast", data: { body: "nota" } }).success).toBe(false);
});

const sleepArtifact = (data: unknown) => ({
  id: "artifact", name: "Sono", type: "sleep", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
  createdAt: "2026-01-01", updatedAt: "2026-01-01", data,
});
const fullNight = {
  trackedSleepTime: 437, score: 82, bedtime: "01:44", wakeTime: "05:01",
  deepMinutes: 80, lightMinutes: 240, remMinutes: 90, awakeMinutes: 27, restingHeartRateBpm: 52, awakenings: 3,
};

test("a sleep artifact carries the detailed night on read, create and update, and the legacy shape stays valid", () => {
  expect(artifactSchema.parse(sleepArtifact(fullNight))).toEqual(sleepArtifact(fullNight));
  expect(artifactSchema.safeParse(sleepArtifact({ trackedSleepTime: 420, score: 80 })).success).toBe(true);
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data: fullNight }).success).toBe(true);
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data: { bedtime: "23:10", awakenings: 0 } }).success).toBe(true);
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data: { restingHeartRateBpm: 0 } }).success).toBe(false);
  expect(updateArtifactRequestSchema.safeParse({ expectedRevision: 1, type: "sleep", data: fullNight }).success).toBe(true);
});

test("a sleep artifact carries the date of the night (the day the person woke up) and stays valid without it", () => {
  const dated = { ...fullNight, date: "2026-12-02" };
  expect(artifactSchema.parse(sleepArtifact(dated))).toEqual(sleepArtifact(dated));
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data: { date: "2026-12-02" } }).success).toBe(true);
  expect(updateArtifactRequestSchema.safeParse({ expectedRevision: 1, type: "sleep", data: dated }).success).toBe(true);
  expect(artifactSchema.safeParse(sleepArtifact(fullNight)).success).toBe(true);
});

test.each([
  ["a date written day first", { date: "02/12/2026" }],
  ["a date without zero padding", { date: "2026-12-2" }],
  ["a date that does not exist", { date: "2026-02-30" }],
  ["a month 13", { date: "2026-13-01" }],
  ["an empty date", { date: "" }],
  ["a date-time", { date: "2026-12-02T05:01:00" }],
])("a sleep artifact refuses %s", (_label, extra) => {
  const data = { trackedSleepTime: 420, score: 80, ...extra };
  expect(artifactSchema.safeParse(sleepArtifact(data)).success).toBe(false);
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data }).success).toBe(false);
  expect(updateArtifactRequestSchema.safeParse({ expectedRevision: 1, type: "sleep", data }).success).toBe(false);
});

const nightInput = { date: "2026-12-02", ...fullNight };

test("the night the agent saves needs the date, the total time and the score; the other fields are optional", () => {
  expect(sleepNightInputSchema.parse(nightInput)).toEqual(nightInput);
  const minimal = { date: "2026-12-02", trackedSleepTime: 195, score: 41 };
  expect(sleepNightInputSchema.parse(minimal)).toEqual(minimal);
  expect(sleepNightInputSchema.safeParse({ ...nightInput, date: undefined }).success).toBe(false);
  expect(sleepNightInputSchema.safeParse({ ...nightInput, trackedSleepTime: undefined }).success).toBe(false);
  expect(sleepNightInputSchema.safeParse({ ...nightInput, score: undefined }).success).toBe(false);
});

test("the saved night accepts zeros as informed values", () => {
  const night = { date: "2026-12-02", trackedSleepTime: 0, score: 0, awakenings: 0, deepMinutes: 0, awakeMinutes: 0 };
  expect(sleepNightInputSchema.parse(night)).toEqual(night);
});

test.each([
  ["a date outside the format", { date: "02/12/2026" }],
  ["a date that does not exist", { date: "2026-02-30" }],
  ["a bedtime outside HH:MM", { bedtime: "1:44" }],
  ["a bedtime with seconds", { bedtime: "01:44:00" }],
  ["a wake time at hour 24", { wakeTime: "24:00" }],
  ["a wake time with minute 60", { wakeTime: "05:60" }],
  ["text instead of a clock", { bedtime: "de madrugada" }],
  ["negative minutes", { deepMinutes: -1 }],
  ["negative total time", { trackedSleepTime: -5 }],
  ["NaN minutes", { remMinutes: Number.NaN }],
  ["fractional awakenings", { awakenings: 1.5 }],
  ["negative awakenings", { awakenings: -1 }],
  ["zero resting heart rate", { restingHeartRateBpm: 0 }],
  ["a score above 100", { score: 101 }],
  ["a negative score", { score: -1 }],
  ["an unknown key", { snoring: 3 }],
])("the saved night refuses %s", (_label, extra) => {
  expect(sleepNightInputSchema.safeParse({ ...nightInput, ...extra }).success).toBe(false);
});

test("the result of saving a night says the ids and what was created", () => {
  const result = { taskId: "t1", artifactId: "a1", taskCreated: true, artifactCreated: false };
  expect(sleepNightResultSchema.parse(result)).toEqual(result);
  expect(sleepNightResultSchema.safeParse({ taskId: "t1", artifactId: "a1" }).success).toBe(false);
});

test.each([
  ["negative minutes", { deepMinutes: -1 }],
  ["NaN minutes", { remMinutes: Number.NaN }],
  ["fractional awakenings", { awakenings: 1.5 }],
  ["negative awakenings", { awakenings: -1 }],
  ["zero resting heart rate", { restingHeartRateBpm: 0 }],
  ["empty bedtime", { bedtime: "" }],
  ["blank wake time", { wakeTime: "  " }],
  ["a bedtime without zero padding", { bedtime: "1:44" }],
  ["a wake time of free text", { wakeTime: "de madrugada" }],
  ["unknown key", { snoring: 3 }],
])("a sleep artifact refuses %s", (_label, extra) => {
  const data = { trackedSleepTime: 420, score: 80, ...extra };
  expect(artifactSchema.safeParse(sleepArtifact(data)).success).toBe(false);
  expect(updateArtifactRequestSchema.safeParse({ expectedRevision: 1, type: "sleep", data }).success).toBe(false);
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data }).success).toBe(false);
});

test("the read schema of a sleep artifact accepts the previous night (or null) and refuses it elsewhere", () => {
  const previous = { date: "2026-12-01", data: { trackedSleepTime: 199, score: 40, date: "2026-12-01", awakenings: 7 } };
  expect(artifactSchema.parse({ ...sleepArtifact(fullNight), previousNight: previous })).toEqual({ ...sleepArtifact(fullNight), previousNight: previous });
  expect(artifactSchema.safeParse({ ...sleepArtifact(fullNight), previousNight: null }).success).toBe(true);
  expect(artifactSchema.safeParse({ ...sleepArtifact(fullNight), previousNight: { date: "2026-02-31", data: previous.data } }).success).toBe(false);
  expect(artifactSchema.safeParse({ ...sleepArtifact(fullNight), previousNight: { date: "2026-12-01" } }).success).toBe(false);
  expect(artifactSchema.safeParse({ ...sleepArtifact({ body: "x" }), type: "text", previousNight: null }).success).toBe(false);
  expect(createArtifactRequestSchema.safeParse({ type: "sleep", data: fullNight, previousNight: null }).success).toBe(false);
});

const deployStep = { id: "unit", name: "Unit", state: "passed", light: false, startedAt: "2026-12-04T13:00:00.000Z", finishedAt: "2026-12-04T13:01:00.000Z", note: null, logBytes: 120 };
const deploySnapshot = {
  commit: "09a2a336f", message: "Merge pull request #248", trigger: "timer", startedAt: "2026-12-04T13:00:00.000Z", finishedAt: null,
  status: "running", conclusion: null,
  sessions: [{ id: "checks", title: "Verificações", steps: [deployStep, { ...deployStep, id: "build", name: "Build", state: "running", finishedAt: null }] }],
};

test("a deploy task is an agent task that never has a situation, in any status", () => {
  const deployCard = { ...agentCard, kind: "deploy", status: "running" };
  expect(taskCardSchema.parse(deployCard)).toEqual(deployCard);
  expect(taskCardSchema.safeParse({ ...deployCard, status: "completed", situation: "reviewed" }).success).toBe(false);
});

test("the deploy snapshot carries sessions and steps, and every step state is known", () => {
  expect(deployRunSnapshotSchema.parse(deploySnapshot)).toEqual(deploySnapshot);
  for (const state of ["pending", "running", "passed", "failed", "stopped", "warning", "skipped"]) {
    const sessions = [{ id: "s", title: "S", steps: [{ ...deployStep, state }] }];
    expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, sessions }).success, state).toBe(true);
  }
  const unknown = [{ id: "s", title: "S", steps: [{ ...deployStep, state: "done" }] }];
  expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, sessions: unknown }).success).toBe(false);
});

test("the deploy snapshot accepts only the four pipeline statuses and refuses what it does not know", () => {
  for (const status of ["running", "completed", "failed", "interrupted"]) {
    expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, status }).success, status).toBe(true);
  }
  expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, status: "queued" }).success).toBe(false);
  expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, trigger: "webhook" }).success).toBe(false);
  expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, extra: 1 }).success).toBe(false);
  expect(deployRunSnapshotSchema.safeParse({ ...deploySnapshot, startedAt: "ontem" }).success).toBe(false);
  expect(deployRunReportResultSchema.parse({ taskId: "t1", created: true })).toEqual({ taskId: "t1", created: true });
});

test("the deploy log chunk counts file bytes apart from its text, and the read carries chunks, next offset, cut and running", () => {
  const chunk = { offset: 0, bytes: 11, text: "***" };
  expect(deployLogChunkInputSchema.parse(chunk)).toEqual(chunk);
  expect(deployLogChunkInputSchema.safeParse({ ...chunk, text: "" }).success).toBe(true);
  expect(deployLogChunkInputSchema.safeParse({ ...chunk, bytes: 0 }).success).toBe(false);
  expect(deployLogChunkInputSchema.safeParse({ ...chunk, offset: -1 }).success).toBe(false);
  expect(deployLogChunkInputSchema.safeParse({ ...chunk, extra: 1 }).success).toBe(false);
  expect(deployLogAppendResultSchema.parse({ size: 11 })).toEqual({ size: 11 });

  const read = { chunks: [{ ...chunk, receivedAt: "2026-12-04T13:00:00.000Z" }], nextOffset: 11, cut: false, running: true, removed: false };
  expect(deployStepLogReadSchema.parse(read)).toEqual(read);
  expect(deployStepLogReadSchema.safeParse({ ...read, cut: "sim" }).success).toBe(false);
  expect(deployStepLogReadSchema.safeParse({ ...read, removed: undefined }).success).toBe(false);
  expect(deployStepLogReadSchema.parse({ ...read, chunks: [], removed: true }).removed).toBe(true);
});

test("a task card and a task carry the agent run that created them, and an empty id is refused", () => {
  expect(taskCardSchema.parse({ ...card, createdByRunId: "run-1" })).toEqual({ ...card, createdByRunId: "run-1" });
  expect(taskSchema.safeParse({ ...card, createdByRunId: "run-1", artifacts: [], subtaskIds: [], requests: [] }).success).toBe(true);
  expect(taskCardSchema.safeParse({ ...card, createdByRunId: "" }).success).toBe(false);
  // O que nao tem proveniencia continua valido, e a chave de idempotencia nunca sai pela API.
  expect(taskCardSchema.safeParse(card).success).toBe(true);
  expect(taskCardSchema.safeParse({ ...card, idempotencyKey: "k" }).success).toBe(false);
});

test("an artifact carries the agent run that created it", () => {
  const artifact = {
    id: "artifact", name: "Nota", type: "text", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
    createdAt: "2026-01-01", updatedAt: "2026-01-01", data: { body: "oi" },
  };
  expect(artifactSchema.parse({ ...artifact, createdByRunId: "run-1" })).toEqual({ ...artifact, createdByRunId: "run-1" });
  expect(artifactSchema.safeParse({ ...artifact, createdByRunId: "" }).success).toBe(false);
  expect(artifactSchema.safeParse({ ...artifact, idempotencyKey: "k" }).success).toBe(false);
});
