import { ulid } from "ulid";
import { ProjectNotFoundError } from "../..";
import { GENERAL_PROJECT_NAME, PERSONAL_PROJECT_NAME } from "../database/tables";
import { sql } from "@repo/sqlite";
import type { Tx } from "../shared/tx";
import { insertProject } from "./insert-project";

/**
 * O projeto `diario` do usuario, criado na primeira necessidade. A transacao ja tem o lock de escrita do arquivo
 * (`BEGIN IMMEDIATE`), entao duas gravacoes ao mesmo tempo nao criam dois.
 */
export async function ensurePersonalProject(tx: Tx, userId: string): Promise<string> {
  const existing = await tx.get<{ id: string }>(sql`SELECT id FROM projects WHERE user_id = ${userId} AND personal`);
  if (existing) return existing.id;

  const id = ulid();
  await insertProject(tx, { id, userId, name: PERSONAL_PROJECT_NAME, personal: true });
  return id;
}

/**
 * O projeto padrao das acoes de IA (`Geral`, ADR 0045), criado na primeira necessidade. Um projeto da pessoa com esse
 * nome (sem diferenciar maiusculas) ja serve: o nome e unico por usuario e ele nao pode ter dois. A transacao ja tem o
 * lock de escrita do arquivo, entao duas chamadas ao mesmo tempo nao criam dois.
 */
export async function ensureGeneralProject(tx: Tx, userId: string): Promise<string> {
  const existing = await tx.get<{ id: string }>(
    sql`SELECT id FROM projects WHERE user_id = ${userId} AND lower(name) = lower(${GENERAL_PROJECT_NAME}) ORDER BY personal DESC LIMIT 1`,
  );
  if (existing) return existing.id;

  // O `diario` nasce antes, como em `create`: o nome dele tambem esta tomado.
  await ensurePersonalProject(tx, userId);
  const id = ulid();
  await insertProject(tx, { id, userId, name: GENERAL_PROJECT_NAME, personal: false });
  return id;
}

/**
 * O que decide o projeto de uma tarefa que nasce. Cada campo e uma regra da resolucao, na ordem em que valem:
 * `projectId`, `recurrenceId` e, por fim, `diario`.
 */
export interface ProjectResolutionInput {
  userId: string;
  /**
   * 1. O projeto que veio na entrada: precisa ser do usuario, senao `ProjectNotFoundError`. `null` pede o `diario`
   * de proposito e vale ate para a ocorrencia de uma serie de outro projeto (a edicao que devolve a tarefa a `diario`).
   */
  projectId?: string | null;
  /** 2. A serie de que a tarefa e uma ocorrencia: ela fica no projeto da serie. */
  recurrenceId?: string | null;
}

/**
 * O projeto de uma tarefa (ou serie) que esta sendo criada. E por aqui que passa toda gravacao que cria tarefa:
 * criacao pela pessoa, calculo de alimento, tarefa por voz, ocorrencia e lote do agente. A primeira regra que se
 * aplica vale; a que nao acha o que procura passa adiante, e o que sobra cai em `diario`.
 */
export async function resolveProjectId(tx: Tx, input: ProjectResolutionInput): Promise<string> {
  if (input.projectId === null) return ensurePersonalProject(tx, input.userId);
  if (input.projectId) {
    const owned = await tx.get<{ id: string }>(sql`
      SELECT id FROM projects WHERE id = ${input.projectId} AND user_id = ${input.userId}`);
    if (!owned) throw new ProjectNotFoundError();
    return owned.id;
  }
  if (input.recurrenceId) {
    const series = await tx.get<{ projectId: string }>(sql`
      SELECT project_id AS "projectId" FROM recurrences WHERE id = ${input.recurrenceId}`);
    if (series) return series.projectId;
  }
  return ensurePersonalProject(tx, input.userId);
}
