import { type BonsaiCompletion, intentUserText, localDay, localInstant, parseWriteIntent, resolveDay, RoutingUnavailableError, WRITE_INTENT, type WriteIntent } from "@repo/routing";
import { promptOf } from "../commands";
import type { StepInit, TurnContext, TurnOutcome } from "../destination";
import { loadWriteContext, type TaskCandidate } from "../write/write-context";

/** Quantas tarefas vao numeradas com o pedido: cada uma custa ~12 tokens, e em CPU o Bonsai le ~16 tokens por segundo. */
export const FAST_WRITE_CANDIDATES = 8;

const WEEKDAY_CODES = { domingo: "sun", segunda: "mon", terca: "tue", quarta: "wed", quinta: "thu", sexta: "fri", sabado: "sat" } as const;
const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const words = (text: string) => new Set(fold(text).match(/[a-z0-9]{3,}/g) ?? []);

/** "qui 24/12 15:00" no fuso do produto, de um ISO com fuso. */
function shortWhen(iso: string): string {
  const date = new Date(iso);
  const local = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  return `${WEEKDAY_SHORT[local.getUTCDay()]} ${dd}/${mm} ${local.toISOString().slice(11, 16)}`;
}

function candidateLabel(task: TaskCandidate): string {
  const when = task.startedAt ? shortWhen(task.startedAt) : task.status === "reserved" ? "reservada" : "em aberto";
  return `${task.name} (${when})`;
}

/**
 * As tarefas que vao numeradas: as que dividem palavras com o pedido primeiro, depois as de horario mais perto de agora.
 * O contexto e o mesmo do agente de escrita (`loadWriteContext`: de ontem a amanha e as acompanhadas em aberto).
 */
export function pickCandidates(tasks: readonly TaskCandidate[], message: string, now: Date): TaskCandidate[] {
  const said = words(message);
  const score = (task: TaskCandidate) => [...words(task.name)].filter((word) => said.has(word)).length;
  const distance = (task: TaskCandidate) => (task.startedAt ? Math.abs(Date.parse(task.startedAt) - now.getTime()) : Number.MAX_SAFE_INTEGER);
  return [...tasks].sort((a, b) => score(b) - score(a) || distance(a) - distance(b)).slice(0, FAST_WRITE_CANDIDATES);
}

const sameName = (a: string, b: string) => fold(a).trim() === fold(b).trim();

/** A hora `HH:MM` local de um ISO com fuso. */
const hhmmOf = (iso: string) => new Date(Date.parse(iso) - 3 * 60 * 60 * 1000).toISOString().slice(11, 16);

/**
 * O comando so vale quando o que ele traz esta no pedido: o Bonsai de 2 bits as vezes inventa uma hora, um dia ou um projeto
 * (no teste, "acrescenta ovos na lista de compras" virou uma tarefa as 18:48 num projeto novo "Lista de compras"). Fora disso o
 * pedido segue o agente de escrita, que le o contexto inteiro.
 * - a hora: o numero dela aparece no pedido, ou e a hora que a tarefa ja tinha ("no mesmo horario");
 * - o dia: a palavra (ou a data) aparece no pedido;
 * - o projeto: ja existe, ou o pedido diz "projeto <nome>";
 * - concluir e cancelar: o pedido nao e uma pergunta ("eu ja paguei o aluguel?" pergunta, nao conta).
 */
export function grounded(intent: WriteIntent, input: { message: string; candidates: readonly TaskCandidate[]; projects: readonly string[] }): boolean {
  const said = fold(input.message);
  const numbers = new Set(said.match(/\d+/g)?.map((value) => String(Number(value))) ?? []);
  const timeSaid = (time: string | undefined, current?: string) =>
    time === undefined || numbers.has(String(Number(time.slice(0, 2)))) || (current !== undefined && hhmmOf(current) === time);
  const daySaid = (day: string | undefined) =>
    day === undefined || (/^\d{4}-/.test(day) ? said.includes(day.slice(8)) : said.includes(fold(day)) || (day === "hoje" && /\bagora\b/.test(said)));
  const projectSaid = (project: string | undefined) =>
    project === undefined || input.projects.some((name) => sameName(name, project)) || said.includes(`projeto ${fold(project)}`);
  const target = (index: number) => input.candidates[index - 1];
  switch (intent.op) {
    case "create":
      return timeSaid(intent.time) && daySaid(intent.day) && projectSaid(intent.project);
    case "series":
      return timeSaid(intent.time) && intent.weekdays.every((day) => said.includes(fold(day).slice(0, 3))) && projectSaid(intent.project);
    case "note":
      return projectSaid(intent.project);
    case "complete":
    case "cancel":
      return !input.message.trim().endsWith("?");
    case "reschedule":
      return timeSaid(intent.time, target(intent.target)?.startedAt) && daySaid(intent.day);
    case "move":
    case "other":
      return true;
  }
}

/** Os argumentos de `apply_changes` de um comando, no molde do agente de escrita; `undefined` quando o comando nao fecha. */
export function applyChangesOf(intent: WriteIntent, input: { candidates: readonly TaskCandidate[]; projects: readonly string[]; now: Date }): Record<string, unknown> | undefined {
  const { now } = input;
  const target = (index: number) => input.candidates[index - 1];
  const nowIso = now.toISOString();
  switch (intent.op) {
    case "create": {
      const day = intent.day ? resolveDay(intent.day, now) : undefined;
      // Com hora: tarefa de referencia na agenda, sem status (o servidor aplica a duracao padrao). Sem hora: algo a fazer,
      // `todo`, com o prazo na meia-noite do dia quando ha dia (regra 7 do agente de escrita).
      const task = intent.time
        ? { name: intent.name, startedAt: localInstant(day ?? localDay(now), intent.time) }
        : { name: intent.name, status: "todo", ...(day ? { estimatedFinishAt: localInstant(day, "00:00") } : {}) };
      return { tasks: [{ ...task, ...(intent.project ? { project: intent.project } : {}) }] };
    }
    case "series":
      return {
        series: [
          {
            name: intent.name,
            frequency: "weekly",
            weekdays: intent.weekdays.map((day) => WEEKDAY_CODES[day]),
            ...(intent.time ? { timeOfDay: intent.time } : {}),
            ...(intent.project ? { project: intent.project } : {}),
          },
        ],
      };
    case "note": {
      const name = intent.text.length > 60 ? `${intent.text.slice(0, 57).trimEnd()}...` : intent.text;
      return { notes: [{ name, content: intent.text, ...(intent.project ? { project: intent.project } : {}) }] };
    }
    case "complete": {
      const task = target(intent.target);
      if (!task) return undefined;
      // Com status: concluida agora. A de referencia (sem status) termina agora (regra 9 do agente de escrita).
      return { taskEdits: [task.status ? { id: task.id, status: "done", finishedAt: nowIso } : { id: task.id, estimatedFinishAt: nowIso }] };
    }
    case "cancel": {
      const task = target(intent.target);
      return task ? { taskEdits: [{ id: task.id, status: "cancel" }] } : undefined;
    }
    case "reschedule": {
      const task = target(intent.target);
      if (!task) return undefined;
      const current = task.startedAt ? new Date(task.startedAt) : undefined;
      const day = intent.day ? resolveDay(intent.day, now) : current ? localDay(current) : undefined;
      const time = intent.time ?? (current ? new Date(current.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(11, 16) : undefined);
      if (!day || !time) return undefined;
      const startedAt = localInstant(day, time);
      // Mantem a duracao que a tarefa tinha.
      const duration = current && task.estimatedFinishAt ? Date.parse(task.estimatedFinishAt) - current.getTime() : undefined;
      const finish = duration !== undefined && duration > 0 ? { estimatedFinishAt: new Date(Date.parse(startedAt) + duration).toISOString() } : {};
      return { taskEdits: [{ id: task.id, startedAt, ...finish }] };
    }
    case "move": {
      const task = target(intent.target);
      // So para um projeto que existe: um nome que o Bonsai inventou nao vira projeto novo.
      const project = input.projects.find((name) => sameName(name, intent.project));
      return task && project ? { taskEdits: [{ id: task.id, project }] } : undefined;
    }
    case "other":
      return undefined;
  }
}

function dayText(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}
function timeText(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}

/** A resposta do turno: uma frase pronta, sem modelo (nada do pedido volta alem do que foi gravado). */
export function answerOf(intent: WriteIntent, args: Record<string, unknown>, candidates: readonly TaskCandidate[]): string {
  const edit = (args.taskEdits as { id: string; startedAt?: string; project?: string }[] | undefined)?.[0];
  const editedName = candidates.find((task) => task.id === edit?.id)?.name ?? "a tarefa";
  switch (intent.op) {
    case "create": {
      const task = (args.tasks as { name: string; startedAt?: string; estimatedFinishAt?: string; project?: string }[])[0];
      const when = task?.startedAt ? ` para ${dayText(task.startedAt)}, às ${timeText(task.startedAt)}` : task?.estimatedFinishAt ? ` para ${dayText(task.estimatedFinishAt)}` : "";
      return `Pronto: criei "${intent.name}"${when}${intent.project ? `, no projeto ${intent.project}` : ""}.`;
    }
    case "series":
      return `Pronto: criei "${intent.name}" toda ${intent.weekdays.join(", ")}${intent.time ? `, às ${intent.time}` : ""}.`;
    case "note":
      return `Pronto: anotei${intent.project ? ` no projeto ${intent.project}` : ""}.`;
    case "complete":
      return `Pronto: marquei "${editedName}" como feita.`;
    case "cancel":
      return `Pronto: cancelei "${editedName}".`;
    case "reschedule":
      return `Pronto: "${editedName}" ficou para ${dayText(edit?.startedAt ?? "")}, às ${timeText(edit?.startedAt ?? "")}.`;
    case "move":
      return `Pronto: "${editedName}" foi para o projeto ${edit?.project}.`;
    case "other":
      return "";
  }
}

/** A chave de idempotencia da escrita rapida: uma por execucao, entao uma nova tentativa devolve o que ja foi gravado. */
export const fastWriteCallId = (runId: string) => `bonsai-write:${runId}`;

/**
 * A escrita pelo Bonsai (ADR 0056): o comando curto vira UMA chamada de `apply_changes` da capability de dominio, a mesma
 * ferramenta do agente de escrita (grava tudo ou nada, marca a execucao, registra `entity.touched`). Devolve `undefined`
 * quando o pedido nao cabe num comando (`outro`, um `#n` fora da lista, um projeto que nao existe) ou o Bonsai nao
 * respondeu: o destino segue com o agente de escrita de antes.
 */
export async function fastWrite(ctx: TurnContext, complete: BonsaiCompletion, step: StepInit): Promise<TurnOutcome | undefined> {
  const now = ctx.run.createdAt;
  const message = promptOf(ctx.turn.text);
  const context = await loadWriteContext({ database: ctx.domain.database, userId: ctx.run.userId, now });
  const candidates = pickCandidates(context.tasks, message, now);
  let line: string;
  try {
    line = (
      await complete({
        system: WRITE_INTENT.system,
        user: intentUserText(message, now, candidates.map((task) => ({ label: candidateLabel(task) }))),
        grammar: WRITE_INTENT.grammar,
        maxTokens: WRITE_INTENT.maxTokens,
        timeoutMs: 60_000,
        signal: ctx.signal,
      })
    ).text;
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    if (error instanceof RoutingUnavailableError) return undefined;
    throw error;
  }
  const intent = parseWriteIntent(line, candidates.length);
  if (!grounded(intent, { message, candidates, projects: context.projects })) return undefined;
  const args = applyChangesOf(intent, { candidates, projects: context.projects, now });
  if (!args) return undefined;
  const apply = ctx.domain.capability().tools?.find((tool) => tool.name === "apply_changes");
  if (!apply) return undefined;
  // O passo `entity` do agente de escrita: so abre quando ha o que gravar (sem comando, o agente de escrita abre o dele).
  return ctx.updates.withStep(step, async () => {
    await apply.execute(fastWriteCallId(ctx.run.id), args as never, ctx.signal);
    return { text: answerOf(intent, args, candidates) };
  });
}
