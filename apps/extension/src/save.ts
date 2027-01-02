import { createTask, editSaved, requestTranscription, saveReading } from "./api";
import { type Draft, readingInputOf, savedChangesOf, taskInputOf, transcriptionInputOf } from "./draft";

type Fetch = typeof fetch;

/** O que foi guardado. `taskError`: o artefato está salvo, mas a tarefa pedida junto não nasceu. */
export interface Saved {
  artifactId: string;
  /** O vídeo já guardado só teve o nome, as tags e os metadados trocados. */
  edited?: true;
  /** A Leitura diária do dia; ausente quando esta tentativa só criou a tarefa ou editou o vídeo. */
  reading?: { taskId: string; taskCreated: boolean; artifactCreated: boolean };
  /** A tarefa própria, quando foi pedida e nasceu. */
  taskId?: string;
  taskError?: unknown;
}

/**
 * Guarda o que está na aba: o vídeo vira o pedido de transcrição e a página, um artefato, os dois na Leitura diária. Depois,
 * se a pessoa pediu, nasce a tarefa com o artefato. Falhar na tarefa não perde o que já foi guardado.
 */
export async function saveDraft(baseUrl: string, draft: Draft, fetchImpl: Fetch = fetch): Promise<Saved> {
  const saved: Saved = draft.savedArtifactId ? { artifactId: draft.savedArtifactId } : await saveContent(baseUrl, draft, fetchImpl);
  if (!draft.task) return saved;
  try {
    const { taskId } = await createTask(baseUrl, taskInputOf(draft, draft.task, saved.artifactId), draft.id, fetchImpl);
    return { ...saved, taskId };
  } catch (taskError) {
    return { ...saved, taskError };
  }
}

async function saveContent(baseUrl: string, draft: Draft, fetchImpl: Fetch): Promise<Saved> {
  // Os `POST` somam as tags e pedem outra transcrição: o que esta aba já guardou é editado no lugar.
  const edited = draft.saved !== undefined && (await editSaved(baseUrl, draft.saved.artifactId, savedChangesOf(draft), fetchImpl));
  if (edited && draft.saved && draft.content.kind === "video") return { artifactId: draft.saved.artifactId, edited };
  if (draft.content.kind === "video") {
    const { taskId, artifactId, created } = await requestTranscription(baseUrl, transcriptionInputOf(draft), fetchImpl);
    return { artifactId, reading: { taskId, taskCreated: false, artifactCreated: created } };
  }
  const { artifactId, ...reading } = await saveReading(baseUrl, readingInputOf(draft), fetchImpl);
  return { artifactId, reading };
}
