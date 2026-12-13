import type { AgentsStore } from "@repo/agents/store";
import { HttpError } from "../../common/http-errors";
import {
  SAVE_CONTENT_RUN_KIND,
  type SavedContentPayload,
  type SavedContentPlace,
  type SavedContentRuns,
} from "./saved-content-runs";

/**
 * `SavedContentRuns` sobre o `agents.db`: `begin` grava a execucao `save-content` `running` (relatada, sem job), `finish`
 * a fecha `succeeded` com onde o conteudo caiu e `fail` a fecha `failed`. Nao ha `external_key`: cada gravacao e uma
 * execucao propria (a pagina guardada de novo atualiza o artefato, mas e outro fato).
 */
export class AgentsStoreSavedContentRuns implements SavedContentRuns {
  constructor(private readonly store: AgentsStore) {}

  async begin(userId: string, payload: SavedContentPayload): Promise<{ runId: string }> {
    const { run } = await this.store.recordRun({ userId, kind: SAVE_CONTENT_RUN_KIND, status: "running", phase: "saving", payload });
    return { runId: run.id };
  }

  async finish(userId: string, runId: string, place: SavedContentPlace): Promise<void> {
    await this.store.settleRun(
      runId,
      { status: "succeeded", phase: "saved", result: { taskId: place.readingTaskId, artifactId: place.artifactId }, meta: { ...place } },
      { userId },
    );
  }

  async fail(userId: string, runId: string, message: string): Promise<void> {
    await this.store.settleRun(runId, { status: "failed", phase: "failed", error: message }, { userId });
  }
}

const unavailable = (): never => {
  throw new HttpError(503, "The agents database is not configured on this server");
};

/** O que a API usa quando nao abriu o `agents.db`: guardar conteudo responde 503, como o relato de deploy. */
export const unavailableSavedContentRuns: SavedContentRuns = { begin: unavailable, finish: unavailable, fail: unavailable };
