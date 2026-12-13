/** O tipo da execucao de um conteudo guardado (`agent_runs.kind`). */
export const SAVE_CONTENT_RUN_KIND = "save-content";

/** O que a execucao guarda de entrada: de onde o conteudo veio e o que e (`agentRunPayloadSchemas["save-content"]`). */
export interface SavedContentPayload {
  source: "daily-reading" | "whatsapp-summary";
  title: string;
  /** O endereco da pagina guardada; o resumo do WhatsApp nao tem. */
  url?: string;
}

/** Onde o conteudo caiu. */
export interface SavedContentPlace {
  readingTaskId: string;
  artifactId: string;
}

/**
 * O registro de cada gravacao de conteudo (extensao, resumo do WhatsApp) como execucao `save-content` do `agents.db`
 * (#354, ordem da D11): `begin` vem antes de o que for gravado em `app.db` (que leva o id da execucao em
 * `created_by_run_id`), e `finish` ou `fail` fecham a execucao depois. Uma queda entre os dois deixa a execucao `running`, e
 * o varredor do worker a fecha como interrompida.
 */
export interface SavedContentRuns {
  begin(userId: string, payload: SavedContentPayload): Promise<{ runId: string }>;
  finish(userId: string, runId: string, place: SavedContentPlace): Promise<void>;
  fail(userId: string, runId: string, message: string): Promise<void>;
}

/** O erro da execucao que nao gravou: fixo, porque `agent_runs.error` chega ao cliente (nunca o texto de uma excecao). */
export const SAVE_FAILED_MESSAGE = "The content could not be saved";
