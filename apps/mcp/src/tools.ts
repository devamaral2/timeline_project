import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { carriesToolContent } from "@repo/contracts/data-origin";
import { frameContent } from "@repo/runtime/content-frame";
import { z } from "zod";
import { type ApiClient, ApiError } from "./api-client";
import { APPLY_CHANGES_DESCRIPTION, applyChangesShape, hasChanges } from "./apply-changes";
import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES, WEEKDAY_CODES } from "./vocabulary";

/** O horario local `HH:MM` (a mesma regra de `sleepWallClockSchema` dos contratos, que o MCP nao importa). */
const WALL_CLOCK = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * Os tipos de texto livre (`FREE_TEXT_ARTIFACT_TYPES` do contrato): o mesmo dado da nota, um texto em markdown.
 * Sao os que o agente reescreve por aqui; a pagina (`web_page`) so nasce na extensao do navegador.
 */
const FREE_TEXT_ARTIFACT_TYPES = ["text", "news", "email_summary", "whatsapp_summary", "youtube_transcript", "web_page"] as const;

/**
 * Como escrever o texto para a tela montar as fichas (`docs/summary-cards.md`). A regra que lê é a do web
 * (`apps/web/src/lib/notes/summary-cards.ts`); aqui vai só o que o agente precisa para escrever.
 */
const SUMMARY_BODY = [
  "The text, in markdown.",
  "For 'news', 'email_summary', 'whatsapp_summary' and 'youtube_transcript' the app turns a text with headings into cards; a text without headings is shown as it is.",
  "Start with a one-paragraph overview, then one '## Group' per group.",
  "Inside a group, write one '### Title' per item (one card each), or a bullet list for one-line items ('- **Sender:** what it says').",
  "In a card these lines are read as fields and leave the text: 'De: name · time' (sender), 'Prazo: text' (deadline; say 'hoje' when it is due today), 'Fontes: [name](url) · [name](url)' (sources); a paragraph made only of links, like '[Responder](url)', becomes the card's buttons.",
  "news: '## Section' (Economia, Cidade...) with one '### Headline' per story. email_summary: groups such as '## Pedem resposta', '## Para saber', '## Sem ação'. whatsapp_summary: groups such as '## Pedem resposta', '## Para saber'; one card per conversation, 'De: contact · time', and a last paragraph like '[Abrir no WhatsApp](https://wa.me/5511999999999)' so the card links to the chat.",
  "news, email_summary and whatsapp_summary MUST have '##' group headings: a body without them is refused.",
  "youtube_transcript: never write it yourself. Send only the video link as the body (to save, transcribe or summarize a YouTube video): the app downloads and transcribes it and builds the document, with the player, in the Leitura diária.",
].join(" ");

/** Os tipos que só existem como fichas: sem os grupos (`##`), a tela não teria o que montar. */
const CARD_ONLY_TYPES = new Set(["news", "email_summary", "whatsapp_summary"]);
const GROUP_HEADING = /^ {0,3}#{2,3}[ \t]+\S/m;

/** Recusa o texto de notícias ou de resumo de e-mail que não viraria fichas (`docs/summary-cards.md`). */
function assertCardBody(type: string, body: string): void {
  if (CARD_ONLY_TYPES.has(type) && !GROUP_HEADING.test(body)) {
    throw new ApiError(
      400,
      `A '${type}' body needs the card format: an opening paragraph, then '## Group' headings with one '### Title' per item (see the body description).`,
    );
  }
}
/** Os tipos de artefato que o dono cria e edita; os de configuracao do agente ficam de fora. */
const ARTIFACT_TYPES = [...FREE_TEXT_ARTIFACT_TYPES, "food", "sleep", "training", "walking_running", "treadmill", "free_training", "custom"] as const;

const idempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,128}$/)
  .describe(
    "Stable key for this exact creation, e.g. 'resumo-diario:2026-11-03'. Calling again with the same key and the same arguments returns the entity already created instead of creating another. Use a new key only for a genuinely new entity.",
  );
/** O conselho de montar a `idempotencyKey` so existe para quem a escreve: o dono. */
const ownerOnly = (api: ApiClient, advice: string): string => (api.run ? "" : advice);

/**
 * O campo `idempotencyKey` das ferramentas de criacao. A execucao do agente geral (ADR 0053) nao o tem: a chave de cada
 * chamada vem do cabecalho `idempotency-key` (`<runId>:<toolCallId>`), que o worker poe e o `ApiClient` repassa, e o modelo nao
 * escreve chave nenhuma. Nesse caso `key` chega `undefined` as ferramentas; o tipo diz sempre `string`, como para o dono.
 */
const keyField = (api: ApiClient): { idempotencyKey: typeof idempotencyKey } => (api.run ? ({} as never) : { idempotencyKey });

/** O projeto da execucao para o que nasce sem projeto dito; do dono, nada muda. */
const inRunProject = <T extends { projectId?: string | null }>(api: ApiClient, entity: T): T =>
  api.run?.projectId && entity.projectId === undefined ? { ...entity, projectId: api.run.projectId } : entity;

const instant = z.string().datetime({ offset: true }).describe("ISO-8601 date-time with offset, e.g. 2026-11-03T07:00:00-03:00");
const tags = z.array(z.string().min(1)).max(20).optional();

const humanKind = z.enum(HUMAN_KINDS).optional().describe("Omit for a common task.");
const humanStatus = z.enum(HUMAN_STATUSES);
const priority = z.enum(PRIORITIES).optional().describe("Omit for medium.");

/** Projeto (ADR 0022 e 0028): o id vem de `list_projects`; o nome que a pessoa disse nunca e um id. */
const PROJECT_ID = "The project 'id' from list_projects (never its name).";
const projectIdOnCreate = z
  .string()
  .min(1)
  .optional()
  .describe(
    `${PROJECT_ID} Set it when the owner names a project: call list_projects first, and create_project when the project they want does not exist yet.`,
  );
const projectIdOnUpdate = z
  .string()
  .min(1)
  .nullable()
  .optional()
  .describe(`${PROJECT_ID} Moves it to that project; null moves it back to the default 'diario'.`);
const projectIdFilter = z.string().min(1).optional().describe(`Only the ones of this project. ${PROJECT_ID}`);

const taskShape = {
  name: z.string().min(1),
  description: z.string().optional(),
  location: z
    .string()
    .max(300)
    .optional()
    .describe(
      "Where the task happens. When the owner names a venue or an address, call search_places first and pass the 'label' of the matching place, so the address is one that exists. Never make up a street, number or city: with no match, pass the place as the owner said it. An empty string on update removes the location.",
    ),
  kind: humanKind,
  status: humanStatus
    .optional()
    .describe(
      "Omit for a plain agenda task that only marks a time. Set it (usually 'todo') for something to be done: the task is then tracked and shows up in list_tracked_tasks. Statuses: 'todo' (open), 'reserved' (kept for later: a reserved task never has a date, so startedAt, estimatedFinishAt and reminders are dropped), 'done' and 'cancel'. Giving a date to a reserved task puts it back to 'todo'.",
    ),
  priority,
  startedAt: instant.optional().describe("Planned start. Omit on a plain agenda task for now."),
  estimatedFinishAt: instant.optional().describe("Planned end, or the deadline of a long-running task."),
  finishedAt: instant.optional().describe("When it was actually finished."),
  longRunning: z
    .boolean()
    .optional()
    .describe("Long-running task: stays out of the agenda, always has a status and never repeats."),
  tags,
  projectId: projectIdOnCreate,
};

/** Na edicao, `null` apaga o campo: sem status a tarefa volta a so marcar um horario. */
const taskPatchShape = {
  ...partial(taskShape),
  projectId: projectIdOnUpdate,
  status: humanStatus.nullable().optional().describe("null removes the status: the task goes back to only marking a time."),
  startedAt: instant.nullable().optional().describe("Planned start; null clears it."),
  estimatedFinishAt: instant.nullable().optional().describe("Planned end or deadline; null clears it."),
  finishedAt: instant.nullable().optional().describe("Actual finish; null clears it."),
};

const ruleShape = {
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int().min(1).optional().describe("Every N days/weeks/months/years. Omit for 1 when creating."),
  weekdays: z.array(z.enum(WEEKDAY_CODES)).min(1).optional().describe("Required for weekly, forbidden otherwise."),
  monthDay: z.number().int().min(1).max(31).optional().describe("Required for monthly and yearly, forbidden otherwise."),
  month: z.number().int().min(1).max(12).optional().describe("Required for yearly, forbidden otherwise."),
  timeOfDay: z.string().regex(/^\d{2}:\d{2}$/).describe("HH:MM in the given time zone."),
  durationMinutes: z.number().int().min(1).optional(),
  timeZone: z.string().min(1).describe("IANA name, e.g. America/Sao_Paulo."),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("First day, YYYY-MM-DD."),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
};

/** O que cada ocorrencia copia. Uma serie so gera tarefas de pessoa, e nunca uma tarefa longa. */
const templateShape = {
  name: z.string().min(1),
  description: z.string().optional(),
  kind: humanKind,
  status: humanStatus
    .optional()
    .describe("Omit for plain agenda occurrences. Set it (usually 'todo') so every occurrence is a tracked task. A series is not 'reserved': a reserved task has no date."),
  tags,
  priority,
  projectId: z
    .string()
    .min(1)
    .optional()
    .describe(`${PROJECT_ID} The series and its new occurrences go to that project; omit for 'diario' on create.`),
};

const revision = z
  .number()
  .int()
  .min(1)
  .describe("The 'revision' returned by the matching get_* tool. The edit is refused if the entity changed since.");

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const EDIT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const measure = z.number().min(0).optional();
const heartRate = z.number().positive().optional();
const trainingEffect = z.number().min(0).max(5).optional();
const range = z.object({ average: z.number().min(0), min: z.number().min(0), max: z.number().min(0) }).optional();

/** Os campos de `save_workout`. Plano: o MCP pede um objeto, e a API recusa o campo que nao e do `type`. */
const workoutShape = {
  type: z
    .enum(["walking_running", "treadmill", "free_training"])
    .describe("walking_running: outdoor walk or run (FIT sport walking/running). treadmill: running or walking on a treadmill (sub_sport treadmill). free_training: heart rate only, no distance (sport generic, strength, indoor)."),
  activity: z.enum(["walking", "running"]).optional().describe("Required for walking_running, refused for the other types."),
  startedAt: instant.describe("Start of the session, ISO-8601 WITH offset, in the owner's local time, e.g. 2027-03-02T07:00:00-03:00. It identifies the session."),
  finishedAt: instant.optional().describe("End of the session, ISO-8601 with offset. Omit when it is start plus duration."),
  durationSeconds: z.number().positive().describe("Timer time in seconds, e.g. 40:00 = 2400."),
  calories: measure,
  avgHeartRateBpm: heartRate,
  maxHeartRateBpm: heartRate,
  minHeartRateBpm: heartRate,
  hrZoneSeconds: z.array(z.number().min(0)).length(6).optional().describe("Seconds per heart rate range, exactly six values: below zone 1, then Z1..Z5, 0 for an empty one."),
  aerobicTrainingEffect: trainingEffect,
  anaerobicTrainingEffect: trainingEffect,
  trainingLoad: measure,
  sourceFile: z.string().min(1).max(200).optional().describe("Watch export file name, e.g. Zepp20270302070000.fit."),
  distanceMeters: measure.describe("walking_running and treadmill only. Metres, e.g. 2,5 km = 2500."),
  avgSpeedKmh: measure,
  maxSpeedKmh: measure,
  cadenceSpm: measure.describe("Average STEPS per minute (Zepp stores strides per leg: double it)."),
  maxCadenceSpm: measure.describe("Maximum steps per minute."),
  steps: z.number().int().min(0).optional().describe("Total steps."),
  strideLengthMeters: measure.describe("Average step length in metres, e.g. 730 mm = 0.73."),
  groundContactMs: range.describe("Ground contact time in ms."),
  verticalOscillationCm: range.describe("Vertical oscillation in CENTIMETRES (62,7 mm = 6.27)."),
  verticalRatioPercent: range.describe("Vertical ratio in percent."),
  splits: z
    .array(
      z.object({
        distanceMeters: z.number().positive(),
        durationSeconds: z.number().positive(),
        heartRateBpm: heartRate,
        calories: measure,
        cadenceSpm: measure,
      }),
    )
    .max(1000)
    .optional()
    .describe("One entry per lap, in order, including the last partial one."),
  route: z
    .array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]))
    .max(200)
    .optional()
    .describe("walking_running only: GPS track as [latitude, longitude] pairs in order, downsampled evenly to at most 200. Only from the file; omit without GPS."),
};

const CREATE_ONLY = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** O registro de origem `tool` volta dentro da moldura (ADR 0082): sozinho ou no meio de uma lista, o resultado inteiro. */
function ok(value: unknown): CallToolResult {
  const json = JSON.stringify(value);
  const text = carriesToolContent(value) ? frameContent("registro do app de origem externa", json) : json;
  return { content: [{ type: "text", text }] };
}

/** O erro da API volta ao modelo como resultado da ferramenta, para ele corrigir os argumentos. */
/** Os campos da regra que a API chama por outro nome: o erro dela tem de citar o argumento que o modelo pode corrigir. */
const TOOL_NAMES_OF_API_FIELDS: Readonly<Record<string, string>> = { byWeekday: "weekdays", byMonthDay: "monthDay", byMonth: "month" };
const inToolTerms = (message: string): string => message.replace(/\bby(?:Weekday|MonthDay|Month)\b/g, (field) => TOOL_NAMES_OF_API_FIELDS[field] ?? field);

async function guarded(run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await run());
  } catch (error) {
    const message = error instanceof ApiError ? inToolTerms(error.message) : "Request to the API failed";
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

function weekdayMask(weekdays: readonly (typeof WEEKDAY_CODES)[number][]): number {
  return weekdays.reduce((mask, code) => mask | (1 << WEEKDAY_CODES.indexOf(code)), 0);
}

/** O fuso padrao do app (`TIME_ZONE` da API): o chat nao escolhe outro para a tarefa agendada. */
const APP_TIME_ZONE = "America/Sao_Paulo";

const scheduledShape = {
  name: z.string().trim().min(1).max(200).describe("Short title of what the assistant will do."),
  instruction: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .describe("What the assistant must do at each run, a complete sentence WITHOUT the time and repetition part."),
  mode: z
    .enum(["once", "repeat", "cron"])
    .describe("'once' for a single run, 'repeat' for a routine, 'cron' only for what 'repeat' cannot say (minutes, several times a day)."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Required for 'once'; for 'repeat', only when the owner said since when."),
  time: WALL_CLOCK.optional().describe(`HH:MM in ${APP_TIME_ZONE}, as the owner said it. Never choose one: ask.`),
  frequency: z.enum(["hourly", "daily", "weekly", "monthly"]).optional().describe("Only for 'repeat'."),
  interval: z.number().int().min(1).optional().describe("Every N hours/days/weeks/months. Omit for 1."),
  weekdays: z.array(z.enum(WEEKDAY_CODES)).min(1).optional().describe("Required for weekly."),
  monthDay: z.number().int().min(1).max(31).optional().describe("Required for monthly."),
  expression: z.string().max(500).optional().describe("Five-field cron expression, only for 'cron'."),
  projectId: projectIdOnCreate,
};

type ScheduledArguments = z.infer<z.ZodObject<typeof scheduledShape>>;

/**
 * O corpo de `POST /api/requests/scheduled`. O que o dono nao disse nao e preenchido: a ferramenta manda perguntar. Sem
 * data, a repeticao conta desde o dia de `now`.
 */
function scheduledBody({ name, instruction, projectId, ...rule }: ScheduledArguments, now: Date) {
  const { mode, date, time, frequency, interval, weekdays, monthDay, expression } = rule;
  const need = (field: string, value: unknown) => {
    if (value === undefined || value === "") {
      throw new ApiError(400, `Nothing was created. Ask the owner: '${field}' was not said, and it must not be guessed.`);
    }
  };
  if (mode === "cron") need("expression", expression);
  if (mode === "once") need("date", date);
  if (mode === "repeat") need("frequency", frequency);
  if (mode === "once" || (mode === "repeat" && frequency !== "hourly")) need("time", time);
  if (mode === "repeat" && frequency === "weekly") need("weekdays", weekdays);
  if (mode === "repeat" && frequency === "monthly") need("monthDay", monthDay);

  const since = date ?? new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(now);
  return {
    name,
    description: instruction,
    ...(projectId ? { projectId } : {}),
    schedule: {
      mode,
      date: since,
      // Sem horario so chega aqui a repeticao por hora (de hora cheia) e o cron, que nao o usa.
      time: time ?? "00:00",
      frequency: frequency ?? "daily",
      interval: interval ?? 1,
      weekdays: weekdays ? weekdayMask(weekdays) : 0,
      monthDay: monthDay ?? Number(since.slice(8)),
      expression: expression ?? "",
      timeZone: APP_TIME_ZONE,
    },
  };
}

/** O que o modelo diz da tarefa que aguarda ativacao: ela nao roda e nao tem proxima execucao (ADR 0081). */
const AWAITING_ACTIVATION_NOTE = "Waiting for the owner to activate it (button 'Ativar'). It does not run and has no next run until then.";

/** O instante por extenso no fuso do app, para o modelo repetir sem fazer a conta. */
const spoken = (instant: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: APP_TIME_ZONE, dateStyle: "full", timeStyle: "short" }).format(new Date(instant));

/**
 * Cria com a chave do chamador. Sem data dita, a repeticao depois da meia-noite manda outro corpo e a API recusa a chave
 * (422): o corpo de ontem a devolve. Uma chave ja usada nao cria nada, entao a segunda ida nunca cria em dobro.
 */
async function createScheduledTask(api: ApiClient, task: ScheduledArguments, key: string): Promise<{ taskId: string }> {
  const post = (now: Date) => api.post<{ taskId: string }>("/api/requests/scheduled", scheduledBody(inRunProject(api, task), now), key);
  try {
    return await post(new Date());
  } catch (error) {
    if (task.date || !(error instanceof ApiError) || error.status !== 422) throw error;
    return post(new Date(Date.now() - 24 * 60 * 60 * 1000));
  }
}

function registerScheduledTaskTool(server: McpServer, api: ApiClient): void {
  server.registerTool(
    "create_scheduled_task",
    {
      description:
        "Create a scheduled task: an instruction the assistant (not the owner) carries out by itself at a time or in a routine, e.g. 'every weekday at 7, summarize my e-mails'. For something the owner will do, use create_task or create_recurrence instead. When the owner did not say the time (or the day, the weekdays, the day of the month), ask before calling: never guess. The task does not run until the owner activates it: after creating, tell the owner the rule and that they need to activate it, and never promise a next run. Runs at least 15 minutes apart, at most 20 scheduled tasks waiting for activation. Never call it while carrying out a scheduled task.",
      inputSchema: { ...scheduledShape, ...keyField(api) },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, ...task }) =>
      guarded(async () => {
        const { taskId } = await createScheduledTask(api, task, key);
        try {
          const { schedule, status, nextRunAt } = await api.get<{ schedule: unknown; status: string; nextRunAt?: string }>(
            `/api/requests/scheduled/${encodeURIComponent(taskId)}`,
          );
          if (status === "awaiting_activation") return { taskId, schedule, status, note: AWAITING_ACTIVATION_NOTE };
          // A repeticao de uma chamada cuja tarefa a pessoa ja ativou.
          return { taskId, schedule, status, ...(nextRunAt ? { nextRunAt, nextRun: spoken(nextRunAt) } : {}) };
        } catch {
          // A tarefa ja existe: um erro aqui faria o modelo cria-la de novo.
          return { taskId };
        }
      }),
  );
}

/**
 * A conversa das duas acoes do chat. O dono diz o id que recebeu no contexto do chat; a execucao do servico nao o recebe: a
 * conversa e a dela, e para a API o id do turno (`runId`) vale como o da conversa (`PUT /api/requests/:requestId/...`).
 */
const conversationField = (api: ApiClient): { conversationId: z.ZodString } =>
  api.run ? ({} as never) : { conversationId: z.string().min(1).describe("Id of the conversation, given in the chat context.") };
const conversationOf = (api: ApiClient, said: string | undefined): string => api.run?.runId ?? (said as string);

export function registerTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    "create_task",
    {
      description:
        "Create a task for the owner. Without 'status' it is a plain agenda task; with 'status' it is something to be done (a to-do), tracked until it is finished. A workout that already happened is not a task you create here: use save_workout. If save_workout is not available, say so instead of improvising.",
      inputSchema: { ...taskShape, ...keyField(api) },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, ...task }) => guarded(() => api.post("/api/tasks", inRunProject(api, task), key)),
  );

  server.registerTool(
    "apply_changes",
    {
      description: APPLY_CHANGES_DESCRIPTION,
      inputSchema: { ...applyChangesShape, ...keyField(api) },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, ...changes }) =>
      guarded(() => {
        if (!hasChanges(changes)) throw new ApiError(400, "apply_changes: nothing to change, give at least one task, note, series or edit");
        return api.post("/api/agent/changes", inRunProject(api, changes as typeof changes & { projectId?: string }), key);
      }),
  );

  server.registerTool(
    "create_artifact",
    {
      description:
        "Create a free-text artifact: a markdown text the owner reads and edits like a note, optionally appearing in existing tasks (use list_agenda_tasks / list_tracked_tasks for ids). Pick the type that says what the text is. For the daily WhatsApp summary use save_whatsapp_summary instead: it belongs to the day's \"Leitura diária\". Never write a workout or a night of sleep as a text artifact: use save_workout or save_sleep_night, and if the tool is not available, say so.",
      inputSchema: {
        name: z.string().min(1).optional(),
        type: z
          .enum(FREE_TEXT_ARTIFACT_TYPES)
          .exclude(["web_page"])
          .optional()
          .describe(
            "What the text is. 'text': a plain note (the default when omitted). 'news': a round-up of news. 'email_summary': the summary of an e-mail inbox. 'youtube_transcript': a YouTube video to transcribe (body: just the video link). The WhatsApp summary has its own tool: save_whatsapp_summary.",
          ),
        body: z.string().min(1).describe(SUMMARY_BODY),
        tags,
        taskIds: z.array(z.string()).optional().describe("Tasks in which the artifact appears from the start."),
        projectId: projectIdOnCreate.describe(
          `${PROJECT_ID} Omit to keep it in the project of the first task in 'taskIds' or, without tasks, in 'diario'. Call list_projects first when the owner names a project, and create_project when it does not exist yet.`,
        ),
        ...keyField(api),
      },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, body, type, ...artifact }) =>
      guarded(() => {
        if (type === "whatsapp_summary") {
          throw new ApiError(400, "Use save_whatsapp_summary: the WhatsApp summary belongs to the day's \"Leitura diária\", not a loose artifact.");
        }
        assertCardBody(type ?? "text", body);
        // Um vídeo do YouTube guardado (só o link) a API transforma no pedido de transcrição.
        // O artefato que ja nasce numa tarefa fica no projeto dela (a API decide): o da execucao so vale para o que nasce solto.
        const placed = artifact.taskIds?.length ? artifact : inRunProject(api, artifact);
        return api.post("/api/artifacts", { ...placed, type: type ?? "text", data: { body } }, key);
      }),
  );

  server.registerTool(
    "save_whatsapp_summary",
    {
      description:
        "Save today's summary of the owner's WhatsApp conversations into the day's \"Leitura diária\" task. Use it on your own initiative, after you read the important conversations with your WhatsApp tools: write the card body and call this tool; do not create a loose artifact. The API creates the day's reading at 18:00 when it does not exist, links the summary to it as a 'whatsapp_summary' artifact and reopens the reading. Calling it again on the same day updates the same summary. Each card's last paragraph should link to the chat with 'https://wa.me/<number>'.",
      inputSchema: {
        title: z.string().min(1).max(300).describe("The summary title, e.g. 'Conversas de hoje'."),
        markdown: z.string().min(1).describe(SUMMARY_BODY),
      },
      annotations: CREATE_ONLY,
    },
    ({ title, markdown }) =>
      guarded(() => {
        assertCardBody("whatsapp_summary", markdown);
        return api.post("/api/tasks/daily-reading/whatsapp-summary", { title, markdown });
      }),
  );

  server.registerTool(
    "save_sleep_night",
    {
      description:
        `Save one night of sleep that you read from the owner's watch (Zepp) into Braid. Call it once per night, on your own initiative, with only the fields the watch gave you: never invent a stage, a heart rate or a time. 'date' is the day the person WOKE UP (the night of 02/12 is the one that ends on 02/12); times are local 'HH:MM'. The first call for a date creates the sleep artifact "Noite de DD/MM" and the task "Dormir" (from bedtime to wake time, starting the day before when the person went to bed before midnight). Calling again for the same date replaces the night's data in the same artifact and moves the same task, without creating another, so you can resend a corrected night.${ownerOnly(api, " Build idempotencyKey from the date and the time of this read, like 'sono:2026-12-02:0715': reuse the same key only to retry the identical call within the same run; a later read of the same night (corrected or updated data) is a new call and needs a new key. If the API answers 422 (key already used with other data), call again with a new key.")} Returns the artifact and task ids and whether each was created.`,
      inputSchema: {
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("The day the person woke up, YYYY-MM-DD, e.g. '2026-12-02'."),
        trackedSleepTime: z.number().min(0).describe("Total minutes slept, e.g. 3h15 = 195."),
        score: z.number().min(0).max(100).describe("The watch's sleep score, 0 to 100."),
        bedtime: WALL_CLOCK.optional().describe("When the person went to bed, local 'HH:MM', e.g. '01:44'."),
        wakeTime: WALL_CLOCK.optional().describe("When the person woke up, local 'HH:MM', e.g. '05:01'."),
        deepMinutes: z.number().min(0).optional().describe("Minutes of deep sleep."),
        lightMinutes: z.number().min(0).optional().describe("Minutes of light sleep."),
        remMinutes: z.number().min(0).optional().describe("Minutes of REM sleep."),
        awakeMinutes: z.number().min(0).optional().describe("Minutes awake during the night."),
        restingHeartRateBpm: z.number().positive().optional().describe("Resting heart rate in bpm (greater than 0)."),
        awakenings: z.number().int().min(0).optional().describe("Number of awakenings; send 0 when the watch says none."),
        ...keyField(api),
      },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, ...night }) => guarded(() => api.post("/api/tasks/sleep-night", night, key)),
  );

  server.registerTool(
    "save_workout",
    {
      description:
        "Save one workout session that happened into Braid. ALWAYS use this when you register a workout for the owner (read from the watch export or told to you): never create_artifact, never a bare create_task, never a text note. It creates the workout artifact (\"Caminhada de DD/MM\", \"Corrida de DD/MM\", \"Esteira de DD/MM\" or \"Treino livre de DD/MM\") and its training task in the \"Saúde\" project, which the API picks. Send only what the watch or the owner gave you: never invent a number, a split or a route. Calling again with the same startedAt updates the same artifact and task, including when you correct the type. One call per session." + ownerOnly(api, " Build idempotencyKey from the start and the time of this read, like 'treino:20270302070000:0915': reuse the same key only to retry the identical call; on a 422 (key already used with other data) call again with a new key."),
      inputSchema: { ...workoutShape, ...keyField(api) },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, ...session }) => guarded(() => api.post("/api/tasks/workout", session, key)),
  );

  server.registerTool(
    "create_recurrence",
    {
      description:
        "Create a recurring series of tasks. Each occurrence copies the name, description, kind, status, tags and priority.",
      inputSchema: { ...templateShape, ...ruleShape, ...keyField(api) },
      annotations: CREATE_ONLY,
    },
    ({ idempotencyKey: key, name, description, kind, status, tags: templateTags, priority: templatePriority, projectId, weekdays, monthDay, month, ...rule }) =>
      guarded(() =>
        api.post(
          "/api/recurrences",
          {
            ...rule,
            interval: rule.interval ?? 1,
            ...(weekdays ? { byWeekday: weekdayMask(weekdays) } : {}),
            ...(monthDay === undefined ? {} : { byMonthDay: monthDay }),
            ...(month === undefined ? {} : { byMonth: month }),
            template: { name, description, kind, status, tags: templateTags, priority: templatePriority, ...inRunProject(api, { projectId }) },
          },
          key,
        ),
      ),
  );

  server.registerTool(
    "list_agenda_tasks",
    {
      description:
        "List the owner's agenda: tasks with a start in a time window, newest first, without the long-running ones and the cancelled ones. Use it to check what already exists before creating. When the result has 'nextCursor', pass it as 'cursor' to get the following page.",
      inputSchema: {
        from: instant.optional(),
        to: instant.optional(),
        kind: z.enum(HUMAN_KINDS).optional().describe("Only tasks of this kind."),
        tag: z.string().optional(),
        projectId: projectIdFilter,
        cursor: z.string().optional().describe("The 'nextCursor' returned by the previous page."),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: READ_ONLY,
    },
    (query) => guarded(() => api.get("/api/tasks", query)),
  );

  server.registerTool(
    "search_places",
    {
      description:
        "Search the map for venues and addresses matching a text (e.g. 'Hospital Mater Dei Belo Horizonte'). Each result's 'label' is the full address to store in a task's 'location'. Add the city or neighbourhood to the text when the owner said it. An empty list means the map does not know the place.",
      inputSchema: {
        query: z.string().min(3).max(200).describe("Name of the venue or the address, as the owner said it."),
        limit: z.number().int().min(1).max(10).default(6),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (query) => guarded(() => api.get("/api/places", query)),
  );

  server.registerTool(
    "list_tracked_tasks",
    {
      description:
        "List the owner's tracked tasks: the ones with a status (to-dos), long-running ones included; a recurring series appears once, by its next open occurrence. The work of the assistant is not one of them: the deploy of the app (each run of the local pipeline), the pages saved to the daily reading and the YouTube transcription requests are agent runs of kinds 'deploy', 'save-content' and 'transcription', outside the task lists. All tasks unless filtered; filters combine with AND. Each task comes with its 'project'. For the open tasks of a project, take its id from list_projects and pass 'projectId' with status ['todo']; the ones kept for later are 'reserved', the finished ones 'done' and 'cancel'. 'from'/'to' compare against the planned start, or the planned end when there is no start; tasks with neither date never match a window.",
      inputSchema: {
        status: z.array(z.enum(HUMAN_STATUSES)).min(1).optional().describe("Match any of these statuses."),
        priority: z.array(z.enum(PRIORITIES)).min(1).optional().describe("Match any of these priorities."),
        tag: z.string().optional().describe("Exact tag, ignoring case."),
        q: z.string().optional().describe("Text to find in the task name, ignoring case."),
        projectId: projectIdFilter,
        from: instant.optional(),
        to: instant.optional(),
        longRunning: z.boolean().optional().describe("true for only the long-running tasks, false for only the others."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY,
    },
    ({ status, priority: priorities, longRunning, ...query }) =>
      guarded(() =>
        api.get("/api/tasks/tracked", {
          ...query,
          status: status?.join(","),
          priority: priorities?.join(","),
          longRunning: longRunning === undefined ? undefined : String(longRunning),
        }),
      ),
  );

  server.registerTool(
    "list_artifacts",
    {
      description:
        "List the owner's artifacts (notes, news, e-mail summaries, YouTube transcripts, food, sleep, training, workout sessions, and 'custom': records of the artifact types the owner created), all of them unless filtered. Filters combine with AND. Use taskId to find the artifacts of one task.",
      inputSchema: {
        type: z.enum(ARTIFACT_TYPES).optional().describe("Only artifacts of this type. Omit for all."),
        tag: z.string().optional().describe("Exact tag, ignoring case."),
        q: z.string().optional().describe("Text to find in the artifact name or, for free text, its body, ignoring case."),
        taskId: z.string().min(1).optional().describe("Only artifacts that appear in this task."),
        projectId: projectIdFilter,
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY,
    },
    (query) => guarded(() => api.get("/api/artifacts", query)),
  );

  registerProjectTools(server, api);
  registerScheduledTaskTool(server, api);

  server.registerTool(
    "list_recurrences",
    {
      description: "List the owner's recurring series, each with its rule and the template every occurrence copies.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => guarded(() => api.get("/api/recurrences")),
  );

  server.registerTool(
    "set_conversation_project",
    {
      description:
        "Put the CURRENT chat conversation in a project, when the owner asks for it ('coloque esta conversa no projeto Casa'). A conversation starts in the 'diario' project and only moves when asked. Pass the conversation id you were given in this chat and the project name exactly as the owner said it (case, accents and a leading 'projeto' do not matter). The result says whether it moved ('moved': true, with the project) or not ('moved': false, with the projects that exist, when the name matches none); tell the owner in one sentence which project the conversation is in now, or that you did not find it and which ones exist (the 'message' field already says it). Never guess another project.",
      inputSchema: {
        ...conversationField(api),
        project: z.string().trim().min(1).max(200).describe("The project name as the owner said it."),
      },
      annotations: EDIT,
    },
    ({ conversationId, project }) =>
      guarded(() => api.put(`/api/requests/${encodeURIComponent(conversationOf(api, conversationId))}/project`, { project })),
  );

  server.registerTool(
    "send_conversation_to_review",
    {
      description:
        "Send the CURRENT chat conversation to review, when the owner asks for it ('manda esta conversa para revisão'). Every conversation starts with 'Pular revisão' on, so each turn that ends well is already reviewed and the conversation goes to Finalizadas (a turn that fails or is interrupted always goes to review). This turns the option off (and Guardada too) and puts the conversation 'to review' right away, so it stays in 'Para agora' until the owner marks it. Pass the conversation id you were given in this chat. Tell the owner in one sentence that you did it (the 'message' field already says it). Never call it on your own initiative.",
      inputSchema: conversationField(api),
      annotations: EDIT,
    },
    ({ conversationId }) =>
      guarded(() => api.put(`/api/requests/${encodeURIComponent(conversationOf(api, conversationId))}/skip-review`, { skipReview: false })),
  );

  registerReadAndEditTools(server, api);
  if (api.run?.mayDelete) registerDeleteTools(server, api);
}

interface Project {
  id: string;
  name: string;
  personal: boolean;
}

/** Os projetos: consultar e criar. Sem renomear nem apagar, como no app. */
function registerProjectTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    "list_projects",
    {
      description:
        "List the owner's projects, the default 'diario' first. Every task and every artifact belongs to one. Use it whenever the owner names a project: to get the 'id' to filter list_tracked_tasks, list_agenda_tasks or list_artifacts, or to put something in it. Match the name ignoring case and accents.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => guarded(() => api.get("/api/projects")),
  );

  server.registerTool(
    "create_project",
    {
      description:
        "Create a project, when the owner asks for a new one or wants what is being created in a project that does not exist yet (check list_projects first). Then pass the returned 'id' as 'projectId'. A name that already exists (ignoring case) is not created again: that project is returned with 'created': false.",
      inputSchema: { name: z.string().trim().min(1).max(60).describe("The project name as the owner said it.") },
      annotations: CREATE_ONLY,
    },
    ({ name }) =>
      guarded(async () => {
        try {
          return { ...(await api.post<Project>("/api/projects", { name })), created: true };
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 409) throw error;
          const projects = await api.get<Project[]>("/api/projects");
          const existing = projects.find((project) => project.name.toLowerCase() === name.toLowerCase());
          if (!existing) throw error;
          return { ...existing, created: false };
        }
      }),
  );
}

const id = (what: string) => z.string().min(1).describe(`Id of the ${what}.`);

/**
 * A tela desenhada (`view`, ADR 0074) repete os dados, com o trajeto do GPS junto: para o agente fica de fora. A do registro de um
 * tipo da pessoa fica, porque so nela estao os nomes e as unidades dos campos.
 */
function withoutScreen(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutScreen);
  if (typeof value !== "object" || value === null) return value;
  const { view, ...rest } = value as Record<string, unknown>;
  const entries = Object.entries(rest).map(([key, item]) => [key, key === "artifact" || key === "artifacts" ? withoutScreen(item) : item]);
  return { ...Object.fromEntries(entries), ...(view !== undefined && rest.type === "custom" ? { view } : {}) };
}

/** Ler uma entidade devolve a `revision` que a edicao exige. */
function registerReadAndEditTools(server: McpServer, api: ApiClient): void {
  const getters = [
    ["get_task", "task", "tasks"],
    ["get_artifact", "artifact", "artifacts"],
    ["get_recurrence", "recurrence", "recurrences"],
  ] as const;
  for (const [name, what, collection] of getters) {
    server.registerTool(
      name,
      {
        description: `Read one ${what} in full, including its 'revision' (needed to edit it).`,
        inputSchema: { id: id(what) },
        annotations: READ_ONLY,
      },
      ({ id: entityId }) => guarded(async () => withoutScreen(await api.get(`/api/${collection}/${encodeURIComponent(entityId)}`))),
    );
  }

  server.registerTool(
    "update_task",
    {
      description:
        "Edit fields of a task. Send only the fields to change. Its artifacts and its subtasks (its main task and its subtasks) are left untouched.",
      inputSchema: { taskId: id("task"), expectedRevision: revision, ...taskPatchShape },
      annotations: EDIT,
    },
    ({ taskId, ...patch }) => guarded(() => api.patch(`/api/tasks/${encodeURIComponent(taskId)}`, patch)),
  );

  server.registerTool(
    "update_artifact",
    {
      description:
        "Edit a free-text artifact (note, news, e-mail summary or YouTube transcript). Send only what changes; 'body' replaces the whole text and the artifact keeps its type. The tasks it appears in are left untouched.",
      inputSchema: {
        artifactId: id("artifact"),
        expectedRevision: revision,
        name: z.string().min(1).optional(),
        body: z.string().min(1).optional().describe(SUMMARY_BODY),
        tags,
        projectId: projectIdOnUpdate,
      },
      annotations: EDIT,
    },
    ({ artifactId, body, ...patch }) =>
      guarded(async () => {
        const path = `/api/artifacts/${encodeURIComponent(artifactId)}`;
        if (body === undefined) return api.patch(path, patch);
        // O corpo novo vai com o tipo do proprio artefato: reescrever um resumo de e-mail nao o transforma em nota.
        const { type } = await api.get<{ type: string }>(path);
        if (!(FREE_TEXT_ARTIFACT_TYPES as readonly string[]).includes(type)) {
          throw new ApiError(400, `Only free-text artifacts (${FREE_TEXT_ARTIFACT_TYPES.join(", ")}) take a new body; this one is '${type}'.`);
        }
        assertCardBody(type, body);
        return api.patch(path, { ...patch, type, data: { body } });
      }),
  );

  server.registerTool(
    "update_recurrence",
    {
      description:
        "Edit a recurring series from today on. Send only the rule fields to change. 'template', when sent, REPLACES the whole template (read it first with get_recurrence).",
      inputSchema: {
        recurrenceId: id("recurrence"),
        expectedRevision: revision,
        ...partial(ruleShape),
        template: z.object(partial(templateShape)).optional(),
      },
      annotations: EDIT,
    },
    ({ recurrenceId, weekdays, monthDay, month, ...patch }) =>
      guarded(() =>
        api.patch(`/api/recurrences/${encodeURIComponent(recurrenceId)}`, {
          ...patch,
          ...(weekdays ? { byWeekday: weekdayMask(weekdays) } : {}),
          ...(monthDay === undefined ? {} : { byMonthDay: monthDay }),
          ...(month === undefined ? {} : { byMonth: month }),
        }),
      ),
  );
}

const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

/** Apagar, so para a execucao de um agente em que a pessoa ligou Apagar (ADR 0109): a chave de acesso nunca as ve. */
function registerDeleteTools(server: McpServer, api: ApiClient): void {
  const deletions = [
    ["delete_task", "task", "tasks", "Its subtasks and its artifacts stay."],
    ["delete_artifact", "artifact", "artifacts", "The tasks it appears in stay."],
    ["delete_recurrence", "recurrence", "recurrences", "Its occurrences from today on go with it; the past ones stay."],
  ] as const;
  for (const [name, what, collection, effect] of deletions) {
    server.registerTool(
      name,
      {
        description: `Delete one ${what}. ${effect} It cannot be undone. Only when the owner asked to delete this one; read it first to be sure, and ask when more than one fits. To cancel or finish a task, use update_task instead.`,
        inputSchema: { id: id(what) },
        annotations: DELETE,
      },
      ({ id: entityId }) =>
        guarded(async () => {
          try {
            await api.delete(`/api/${collection}/${encodeURIComponent(entityId)}`);
            return { id: entityId, deleted: true };
          } catch (error) {
            // A chamada repetida de uma execucao retomada acha o item ja apagado: nao e falha, e o modelo sabe que ele nao existe.
            if (!(error instanceof ApiError) || error.status !== 404) throw error;
            return { id: entityId, deleted: false, message: `This ${what} does not exist or was already deleted.` };
          }
        }),
    );
  }
}

/** Todos os campos opcionais: numa edicao, so o que veio muda. */
function partial<T extends Record<string, z.ZodType>>(shape: T): { [K in keyof T]: z.ZodOptional<T[K]> } {
  return Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, z.optional(schema)])) as {
    [K in keyof T]: z.ZodOptional<T[K]>;
  };
}
