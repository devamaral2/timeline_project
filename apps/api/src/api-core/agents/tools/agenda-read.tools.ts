import { z } from "zod";
import { ACTORS, AGENDA_KINDS, ARTIFACT_TYPES, PRIORITIES, TASK_STATUSES } from "../../../domain";
import type { AgentTool, AgentToolResult } from "../agent-tool";

/**
 * A leitura ampla da agenda (spec #321, ADR 0038): as mesmas leituras do MCP de hoje, como ferramentas que chamam os casos
 * de uso da API com a identidade do dono do pedido. So os perfis que fazem mais que registrar as tem (`geral`, `email`,
 * `whatsapp`); a `query_entities` cobre o resto. Nenhuma grava.
 */

/** Quantas letras de resultado voltam ao agente: o resultado vai para o modelo, entao tem teto. */
export const AGENDA_READ_MAX_CHARS = 12_000;

const instant = z.string().datetime({ offset: true }).describe("Instante ISO-8601 com fuso, ex. 2026-11-03T07:00:00-03:00.");
const limit = z.number().int().min(1).max(100).optional().describe("Quantos itens, no máximo (1 a 100).");
const projectId = z.string().min(1).optional().describe("Só os deste projeto: o `id` que vem de list_projects (nunca o nome).");

const enumOf = <T extends string>(values: readonly T[]) => z.enum(values as unknown as [T, ...T[]]);

export const listAgendaInput = z.object({
  from: instant.optional(),
  to: instant.optional(),
  actor: z.enum(ACTORS).optional().describe("Quem faz a tarefa: human ou agent. Omita para as duas."),
  kind: enumOf(AGENDA_KINDS).optional(),
  tag: z.string().min(1).optional(),
  projectId,
  cursor: z.string().min(1).optional().describe("O `nextCursor` da página anterior."),
  limit,
});
export type ListAgendaInput = z.infer<typeof listAgendaInput>;

export const listTrackedInput = z.object({
  actor: z.enum(ACTORS).optional(),
  status: z.array(enumOf(TASK_STATUSES)).min(1).optional(),
  priority: z.array(enumOf(PRIORITIES)).min(1).optional(),
  tag: z.string().min(1).optional(),
  projectId,
  q: z.string().min(1).optional().describe("Busca no nome e na descrição."),
  from: instant.optional(),
  to: instant.optional(),
  longRunning: z.boolean().optional(),
  limit,
});
export type ListTrackedInput = z.infer<typeof listTrackedInput>;

export const listArtifactsInput = z.object({
  type: enumOf(ARTIFACT_TYPES).optional(),
  tag: z.string().min(1).optional(),
  q: z.string().min(1).optional().describe("Busca no nome e, nos textos, no corpo."),
  taskId: z.string().min(1).optional().describe("Só os artefatos desta tarefa."),
  projectId,
  limit,
});
export type ListArtifactsInput = z.infer<typeof listArtifactsInput>;

/** O que as leituras precisam do servidor: cada uma devolve o que a rota HTTP devolveria, ou `null` quando nao existe. */
export interface AgendaReaders {
  getTask(userId: string, taskId: string): Promise<unknown | null>;
  getArtifact(userId: string, artifactId: string): Promise<unknown | null>;
  getRecurrence(userId: string, recurrenceId: string): Promise<unknown | null>;
  listAgendaTasks(userId: string, filter: ListAgendaInput): Promise<unknown>;
  listTrackedTasks(userId: string, filter: ListTrackedInput): Promise<unknown>;
  listArtifacts(userId: string, filter: ListArtifactsInput): Promise<unknown>;
  listRecurrences(userId: string): Promise<unknown>;
  listProjects(userId: string): Promise<unknown>;
  searchPlaces(query: string, limit?: number): Promise<unknown>;
}

/** Os `id` que o resultado mostrou: so eles, e a lista curta, podem ser alvo de uma alteracao na sessao. */
export function idsIn(value: unknown, found: Set<string> = new Set()): string[] {
  if (Array.isArray(value)) for (const item of value) idsIn(item, found);
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "id" && typeof item === "string") found.add(item);
      else idsIn(item, found);
    }
  }
  return [...found];
}

function present(value: unknown): AgentToolResult {
  const body = JSON.stringify(value ?? null);
  return {
    text: body.length > AGENDA_READ_MAX_CHARS ? `${body.slice(0, AGENDA_READ_MAX_CHARS)}… (cortado: refine o filtro)` : body,
    ids: idsIn(value),
  };
}

/** Um erro do caso de uso (outra pessoa, filtro invalido) volta ao agente como resultado da ferramenta. */
async function guarded(run: () => Promise<unknown>, missing?: string): Promise<AgentToolResult> {
  try {
    const value = await run();
    if (value === null && missing) return { failed: true, text: missing };
    return present(value);
  } catch (error) {
    return { failed: true, text: error instanceof Error ? error.message : String(error) };
  }
}

export function agendaReadTools(readers: AgendaReaders): AgentTool[] {
  const idInput = (name: string, what: string) => z.object({ [name]: z.string().min(1).describe(`O id ${what}.`) });
  const tools: AgentTool<never>[] = [
    {
      name: "get_task", writes: false,
      description: "Uma tarefa por id, com os artefatos, a série e o projeto dela. Devolve também o `revision`.",
      input: idInput("taskId", "da tarefa") as never,
      execute: ({ taskId }: { taskId: string }, { owner }) => guarded(() => readers.getTask(owner.userId, taskId), "Tarefa não encontrada."),
    },
    {
      name: "get_artifact", writes: false,
      description: "Um artefato por id, com o conteúdo e as tarefas a que pertence.",
      input: idInput("artifactId", "do artefato") as never,
      execute: ({ artifactId }: { artifactId: string }, { owner }) => guarded(() => readers.getArtifact(owner.userId, artifactId), "Artefato não encontrado."),
    },
    {
      name: "get_recurrence", writes: false,
      description: "Uma série (recorrência) por id, com o modelo que cada ocorrência copia.",
      input: idInput("recurrenceId", "da série") as never,
      execute: ({ recurrenceId }: { recurrenceId: string }, { owner }) => guarded(() => readers.getRecurrence(owner.userId, recurrenceId), "Série não encontrada."),
    },
    {
      name: "list_agenda_tasks", writes: false,
      description: "A agenda: as tarefas num período (`from` e `to`), de pessoa e de agente, paginadas. Séries geradas até o fim do período.",
      input: listAgendaInput as never,
      execute: (input: ListAgendaInput, { owner }) => guarded(() => readers.listAgendaTasks(owner.userId, input)),
    },
    {
      name: "list_tracked_tasks", writes: false,
      description: "As tarefas acompanhadas (com status), de pessoa e de agente, incluindo as longas. Filtre por status, prioridade, tag, projeto ou texto.",
      input: listTrackedInput as never,
      execute: (input: ListTrackedInput, { owner }) => guarded(() => readers.listTrackedTasks(owner.userId, input)),
    },
    {
      name: "list_artifacts", writes: false,
      description: "Os artefatos da pessoa, do editado mais recentemente para o mais antigo. Filtre por tipo, tag, texto, tarefa ou projeto.",
      input: listArtifactsInput as never,
      execute: (input: ListArtifactsInput, { owner }) => guarded(() => readers.listArtifacts(owner.userId, input)),
    },
    {
      name: "list_recurrences", writes: false,
      description: "As séries (recorrências) da pessoa.",
      input: z.object({}) as never,
      execute: (_input: unknown, { owner }) => guarded(() => readers.listRecurrences(owner.userId)),
    },
    {
      name: "list_projects", writes: false,
      description: "Os projetos da pessoa, com o `id` de cada um (`diario` primeiro).",
      input: z.object({}) as never,
      execute: (_input: unknown, { owner }) => guarded(() => readers.listProjects(owner.userId)),
    },
    {
      name: "search_places", writes: false,
      description: "Busca um lugar pelo nome ou endereço nos mapas e devolve as sugestões.",
      input: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(10).optional() }) as never,
      execute: ({ query, limit: max }: { query: string; limit?: number }) => guarded(() => readers.searchPlaces(query, max)),
    },
  ];
  return tools as AgentTool[];
}
