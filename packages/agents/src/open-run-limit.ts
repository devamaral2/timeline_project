import { sql, type SqlExecutor } from "@repo/sqlite";
import { FOOD_GENERATION_RUN_KIND } from "./food-generation-run";
import { TRANSCRIPTION_RUN_KIND } from "./transcription-run";

/**
 * Quantas execucoes abertas (na fila ou rodando) uma pessoa tem ao mesmo tempo. Aqui moram os numeros, e
 * `enqueueInTransaction`, por onde passa toda execucao com job, e o unico que os cobra. As do proprio sistema (`systemOwned`) nao
 * sao recusadas nem contam, e a relatada de fora (sem job) nao ocupa vaga: ninguem aqui a roda.
 */
export const MAX_OPEN_RUNS_PER_USER = 10;

/**
 * Os videos que esperam transcricao tem contagem propria, fora da de cima: quem os roda e o computador de casa, que pode estar
 * desligado, e isso nao impede a pessoa de conversar. E as outras execucoes abertas nao impedem pedir um video.
 */
export const MAX_PENDING_TRANSCRIPTIONS_PER_USER = 10;

/**
 * Os alimentos que esperam os nutrientes tambem tem contagem propria: o calculo e systemOwned (a pessoa nao cancelou, o
 * alimento ja nasceu) e gasta chamada de modelo, entao nao pode escapar do teto. Acima dele o alimento fica `pending`
 * esperando a varredura abrir a execucao quando uma vaga liberar.
 */
export const MAX_OPEN_FOOD_GENERATIONS_PER_USER = 10;

export const openRunLimitMessage = (limit: number) =>
  `Você já tem ${limit} pedidos em andamento. Espere um deles terminar, ou cancele algum, e tente de novo.`;

export const pendingTranscriptionLimitMessage = (limit: number) =>
  `Você já tem ${limit} vídeos esperando transcrição. Espere um deles terminar, ou cancele algum, e tente de novo.`;

/** A pessoa ja esta no teto: nada e criado. A mensagem diz qual dos dois. */
export class OpenRunLimitError extends Error {
  constructor(
    readonly limit: number,
    message = openRunLimitMessage(limit),
  ) {
    super(message);
    this.name = "OpenRunLimitError";
  }
}

/** Na transacao que cria a execucao, para dois pedidos ao mesmo tempo nao passarem os dois pela ultima vaga. */
export async function assertOpenRunSlotIn(tx: SqlExecutor, userId: string, kind: string): Promise<void> {
  if (kind === TRANSCRIPTION_RUN_KIND) {
    const row = await tx.get<{ open: number }>(
      sql`SELECT count(*) AS "open" FROM agent_jobs WHERE user_id = ${userId} AND status IN ('queued', 'running') AND system_owned = 0
          AND kind = ${TRANSCRIPTION_RUN_KIND}`,
    );
    if ((row?.open ?? 0) < MAX_PENDING_TRANSCRIPTIONS_PER_USER) return;
    throw new OpenRunLimitError(MAX_PENDING_TRANSCRIPTIONS_PER_USER, pendingTranscriptionLimitMessage(MAX_PENDING_TRANSCRIPTIONS_PER_USER));
  }
  if (kind === FOOD_GENERATION_RUN_KIND) {
    const row = await tx.get<{ open: number }>(
      sql`SELECT count(*) AS "open" FROM agent_jobs WHERE user_id = ${userId} AND status IN ('queued', 'running')
          AND kind = ${FOOD_GENERATION_RUN_KIND}`,
    );
    if ((row?.open ?? 0) < MAX_OPEN_FOOD_GENERATIONS_PER_USER) return;
    throw new OpenRunLimitError(MAX_OPEN_FOOD_GENERATIONS_PER_USER);
  }
  const row = await tx.get<{ open: number }>(
    sql`SELECT count(*) AS "open" FROM agent_jobs WHERE user_id = ${userId} AND status IN ('queued', 'running') AND system_owned = 0
        AND kind NOT IN (${TRANSCRIPTION_RUN_KIND}, ${FOOD_GENERATION_RUN_KIND})`,
  );
  if ((row?.open ?? 0) < MAX_OPEN_RUNS_PER_USER) return;
  throw new OpenRunLimitError(MAX_OPEN_RUNS_PER_USER);
}
