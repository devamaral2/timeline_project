import type { DailyReadingResult, SleepNightResult, SleepNightInput, WhatsAppSummaryInput, WorkoutSessionInput, WorkoutSessionResult } from "@repo/contracts";
import { sleepNightInputSchema, whatsappSummaryInputSchema, workoutSessionInputSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import { artifactModelOf, type ArtifactModel } from "../../../domain";
import type { ConversationActions } from "../../requests/conversation-actions";
import type { NewEntity, RequestStore, TurnRef } from "../../requests/request-store";
import type { AgentTool, AgentToolContext, AgentToolResult } from "../agent-tool";

/**
 * As escritas proprias do agente geral (spec #321, ADR 0038): cada uma ja e atomica hoje e chama o caso de uso da API com
 * a identidade do dono do pedido, assinando com o modelo da sessao. O que gravam liga-se ao passo (`creates`, `updates`),
 * como o que o `apply_changes` grava, para o turno mostrar a previa. Nenhuma apaga.
 */

/** O que as escritas precisam do servidor: os casos de uso das rotas `.../workout`, `.../sleep-night` e afins. */
export interface AgendaWriters {
  saveWorkout(userId: string, input: WorkoutSessionInput, writer?: ArtifactModel): Promise<WorkoutSessionResult>;
  saveSleepNight(userId: string, input: SleepNightInput, writer?: ArtifactModel): Promise<SleepNightResult>;
  saveWhatsAppSummary(userId: string, input: WhatsAppSummaryInput, writer?: ArtifactModel): Promise<DailyReadingResult>;
  /** O corpo de `POST /api/requests/scheduled`; `turn` e o turno que pediu, para repetir devolver a mesma tarefa. */
  createScheduledTask(userId: string, body: unknown, turn?: TurnRef): Promise<{ taskId: string }>;
}

const WEEKDAY_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
/** O fuso padrao do app (`TIME_ZONE` da API): o chat nao escolhe outro para a tarefa agendada. */
const APP_TIME_ZONE = "America/Sao_Paulo";
const WALL_CLOCK = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const createScheduledTaskInput = z.object({
  name: z.string().trim().min(1).max(200).describe("Título curto do que o assistente fará."),
  instruction: z.string().trim().min(1).max(4000).describe("O que o assistente deve fazer a cada execução, numa frase completa SEM o horário nem a repetição."),
  mode: z.enum(["once", "repeat", "cron"]).describe("'once' para uma execução só, 'repeat' para uma rotina, 'cron' só para o que 'repeat' não diz (minutos, várias vezes ao dia)."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("AAAA-MM-DD. Obrigatório em 'once'; em 'repeat', só quando a pessoa disse desde quando."),
  time: WALL_CLOCK.optional().describe(`HH:MM em ${APP_TIME_ZONE}, como a pessoa disse. Nunca escolha um: pergunte.`),
  frequency: z.enum(["hourly", "daily", "weekly", "monthly"]).optional().describe("Só em 'repeat'."),
  interval: z.number().int().min(1).optional().describe("A cada N horas, dias, semanas ou meses. Omita para 1."),
  weekdays: z.array(z.enum(WEEKDAY_CODES)).min(1).optional().describe("Obrigatório em 'weekly'."),
  monthDay: z.number().int().min(1).max(31).optional().describe("Obrigatório em 'monthly'."),
  expression: z.string().max(500).optional().describe("Expressão cron de cinco campos, só em 'cron'."),
  projectId: z.string().min(1).optional().describe("O `id` de um projeto de list_projects (nunca o nome)."),
});
export type CreateScheduledTaskInput = z.infer<typeof createScheduledTaskInput>;

/**
 * O corpo de `POST /api/requests/scheduled`. O que a pessoa nao disse nao e preenchido: a ferramenta devolve o que falta,
 * para o agente perguntar. Sem data, a repeticao conta desde o dia de `now`.
 */
export function scheduledTaskBody({ name, instruction, projectId, ...rule }: CreateScheduledTaskInput, now: Date) {
  const { mode, date, time, frequency, interval, weekdays, monthDay, expression } = rule;
  const need = (field: string, value: unknown) => {
    if (value === undefined || value === "") throw new Error(`Nada foi criado. Pergunte à pessoa: '${field}' não foi dito, e não deve ser inventado.`);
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
      weekdays: weekdays ? weekdays.reduce((mask, code) => mask | (1 << WEEKDAY_CODES.indexOf(code)), 0) : 0,
      monthDay: monthDay ?? Number(since.slice(8)),
      expression: expression ?? "",
      timeZone: APP_TIME_ZONE,
    },
  };
}

const NOT_IN_RUN = "Uma execução agendada não cria tarefas agendadas.";

export interface AgendaWriteDeps {
  writers: AgendaWriters;
  /** Pôr a conversa num projeto e mandá-la para revisão (ADR 0026). */
  conversation: ConversationActions;
  store: Pick<RequestStore, "recordStepEntities">;
  /** O relogio do servidor, para a data do dia quando a pessoa nao disse. */
  clock?: () => Date;
}

function failure(error: unknown): AgentToolResult {
  return { failed: true, text: error instanceof Error ? error.message : String(error) };
}

/** Liga ao passo o que a ferramenta gravou e o conta como tocado, para o turno mostrar a previa. */
async function link(deps: AgendaWriteDeps, context: AgentToolContext, entities: readonly NewEntity[]): Promise<void> {
  await deps.store.recordStepEntities(undefined, { requestId: context.task.requestId, stepId: context.task.stepId, entities });
  context.state.touch(entities);
  for (const entity of entities) context.state.knownIds.add(entity.id);
}

export function agendaWriteTools(deps: AgendaWriteDeps): AgentTool[] {
  const { writers, conversation } = deps;
  const writerOf = (context: AgentToolContext) => artifactModelOf(context.model.provider, context.model.model);
  const tools: AgentTool<never>[] = [
    {
      name: "save_workout", writes: true,
      description: [
        "Guarda UM treino que aconteceu, lido do relógio ou dito pela pessoa: cria o artefato do treino (caminhada, corrida, esteira ou treino livre) e a tarefa de treino no projeto Saúde.",
        "Mande só o que o relógio ou a pessoa disse: nunca invente número, volta nem trajeto. Chamar de novo com o mesmo `startedAt` atualiza o mesmo artefato e a mesma tarefa.",
      ].join("\n"),
      input: workoutSessionInputSchema as never,
      async execute(input: WorkoutSessionInput, context: AgentToolContext) {
        try {
          const saved = await writers.saveWorkout(context.owner.userId, input, writerOf(context));
          await link(deps, context, [
            { kind: "artifact", id: saved.artifactId, operation: saved.artifactCreated ? "create" : "update" },
            { kind: "task", id: saved.taskId, operation: saved.taskCreated ? "create" : "update" },
          ]);
          return { text: JSON.stringify(saved), ids: [saved.artifactId, saved.taskId] };
        } catch (error) {
          return failure(error);
        }
      },
    },
    {
      name: "save_sleep_night", writes: true,
      description: [
        "Guarda UMA noite de sono lida do relógio (Zepp): cria o artefato \"Noite de DD/MM\" e a tarefa \"Dormir\". `date` é o dia em que a pessoa ACORDOU; os horários são HH:MM locais.",
        "Mande só o que o relógio trouxe: nunca invente estágio, frequência cardíaca nem horário. Chamar de novo na mesma data substitui os dados da noite, sem criar outra.",
      ].join("\n"),
      input: sleepNightInputSchema as never,
      async execute(input: SleepNightInput, context: AgentToolContext) {
        try {
          const saved = await writers.saveSleepNight(context.owner.userId, input, writerOf(context));
          await link(deps, context, [
            { kind: "artifact", id: saved.artifactId, operation: saved.artifactCreated ? "create" : "update" },
            { kind: "task", id: saved.taskId, operation: saved.taskCreated ? "create" : "update" },
          ]);
          return { text: JSON.stringify(saved), ids: [saved.artifactId, saved.taskId] };
        } catch (error) {
          return failure(error);
        }
      },
    },
    {
      name: "save_whatsapp_summary", writes: true, ownerOnly: true,
      description: [
        "Guarda o resumo do dia das conversas do WhatsApp na tarefa \"Leitura diária\" do dia, como artefato `whatsapp_summary`. Escreva o corpo em fichas: um parágrafo de abertura e depois um `## Grupo` por grupo, com um `### Título` por conversa.",
        "A API cria a leitura do dia às 18h se ela não existe. Chamar de novo no mesmo dia atualiza o mesmo resumo.",
      ].join("\n"),
      input: whatsappSummaryInputSchema as never,
      async execute(input: WhatsAppSummaryInput, context: AgentToolContext) {
        try {
          const saved = await writers.saveWhatsAppSummary(context.owner.userId, input, writerOf(context));
          await link(deps, context, [
            { kind: "artifact", id: saved.artifactId, operation: saved.artifactCreated ? "create" : "update" },
            { kind: "task", id: saved.taskId, operation: saved.taskCreated ? "create" : "update" },
          ]);
          return { text: JSON.stringify(saved), ids: [saved.artifactId, saved.taskId] };
        } catch (error) {
          return failure(error);
        }
      },
    },
    {
      name: "create_scheduled_task", writes: true,
      description: [
        "Cria uma tarefa agendada: uma instrução que o assistente (não a pessoa) executa sozinho num horário ou numa rotina, ex.: \"todo dia útil às 7h, resuma meus e-mails\". Para algo que a pessoa fará, use apply_changes.",
        "Quando a pessoa não disse o horário (ou o dia, os dias da semana, o dia do mês), pergunte antes de chamar: nunca chute. Depois, diga a regra e a próxima execução. No máximo 20 tarefas agendadas ativas, com ao menos 15 minutos entre execuções.",
      ].join("\n"),
      input: createScheduledTaskInput as never,
      async execute(input: CreateScheduledTaskInput, context: AgentToolContext) {
        // Uma execucao agendada nao cria tarefas agendadas (ADR 0036).
        if (context.task.scheduledRun) return { failed: true, text: NOT_IN_RUN };
        try {
          const now = deps.clock?.() ?? new Date();
          const { taskId } = await writers.createScheduledTask(
            context.owner.userId, scheduledTaskBody(input, now),
            { id: context.task.requestId, ...(context.task.turnId ? { turnId: context.task.turnId } : {}) },
          );
          await link(deps, context, [{ kind: "task", id: taskId, operation: "create" }]);
          return { text: JSON.stringify({ taskId }), ids: [taskId] };
        } catch (error) {
          return failure(error);
        }
      },
    },
    {
      name: "set_conversation_project", writes: true,
      description: "Põe ESTA conversa num projeto, quando a pessoa pede (\"põe esta conversa no projeto Casa\"). Passe o nome do projeto como ela disse; se não existir, a resposta lista os que existem.",
      input: z.object({ project: z.string().min(1).describe("O nome do projeto, como a pessoa disse.") }) as never,
      async execute({ project }: { project: string }, context: AgentToolContext) {
        try {
          return { text: await conversation.setProject(context.task.id, context.owner.userId, project) };
        } catch (error) {
          return failure(error);
        }
      },
    },
    {
      name: "send_conversation_to_review", writes: true,
      description: "Manda ESTA conversa para revisão (desliga Revisada e Guardada), quando a pessoa pede.",
      input: z.object({}) as never,
      async execute(_input: unknown, context: AgentToolContext) {
        try {
          return { text: await conversation.sendToReview(context.task.id, context.owner.userId) };
        } catch (error) {
          return failure(error);
        }
      },
    },
  ];
  return tools as AgentTool[];
}
