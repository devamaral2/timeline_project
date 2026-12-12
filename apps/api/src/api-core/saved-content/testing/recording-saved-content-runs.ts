import type { SavedContentPayload, SavedContentPlace, SavedContentRuns } from "../saved-content-runs";

/** O registro em memoria que os testes dos casos de uso conferem: o que comecou, o que fechou e em que ordem. */
export class RecordingSavedContentRuns implements SavedContentRuns {
  readonly begun: { userId: string; runId: string; payload: SavedContentPayload }[] = [];
  readonly finished: { runId: string; place: SavedContentPlace }[] = [];
  readonly failed: { runId: string; message: string }[] = [];
  /** O que roda quando `begin` e chamado: o teste olha o que ja foi gravado a essa altura. */
  onBegin: () => void = () => undefined;

  async begin(userId: string, payload: SavedContentPayload): Promise<{ runId: string }> {
    this.onBegin();
    const runId = `run-${this.begun.length + 1}`;
    this.begun.push({ userId, runId, payload });
    return { runId };
  }

  async finish(_userId: string, runId: string, place: SavedContentPlace): Promise<void> {
    this.finished.push({ runId, place });
  }

  async fail(_userId: string, runId: string, message: string): Promise<void> {
    this.failed.push({ runId, message });
  }
}
