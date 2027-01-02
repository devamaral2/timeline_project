import type { CreateTaskInput, DailyReadingInput, SavedContentMetadata, TranscriptionRequestInput } from "@repo/contracts";
import type { SavedChanges } from "./api";
import type { Captured } from "./capture";
import { metadataOf, oneLine } from "./capture/metadata";

const TITLE_MAX = 300;
const TAG_MAX = 60;
const TAGS_MAX = 30;

/** A tarefa que nasce ligada ao artefato, além da Leitura diária. */
export interface DraftTask {
  name: string;
  /** O valor de um campo `datetime-local`, na hora do computador; vazio, a tarefa fica sem data. */
  startsAt: string;
  /** Vazio, a tarefa fica no projeto padrão. */
  projectId: string;
}

/** O que está escrito na aba, antes de guardar. */
export interface Draft {
  /** A chave da criação da tarefa: tentar de novo não cria outra. */
  id: string;
  /** O endereço da aba quando ela foi lida: outro endereço é outro rascunho. */
  tabUrl: string;
  content: Captured;
  title: string;
  author: string;
  publishedOn: string;
  summary: string;
  tags: string[];
  /** A tag que ainda está sendo digitada. */
  typedTag?: string;
  /** Nulo: sem tarefa própria. */
  task: DraftTask | null;
  /** O artefato já foi guardado e só a tarefa falhou: a próxima tentativa cria só ela. */
  savedArtifactId?: string;
  /**
   * O artefato já guardado por esta aba e o título com que ele ficou: reabri-la lê a página de novo, mas mantém o que a pessoa
   * escreveu, e guardar de novo edita esse artefato.
   */
  saved?: { artifactId: string; title: string };
}

export function draftOf(content: Captured, tabUrl: string, id: string = crypto.randomUUID()): Draft {
  const { author = "", publishedOn = "", summary = "" } = content.metadata ?? {};
  return { id, tabUrl, content, title: content.title ?? "", author, publishedOn, summary, tags: [], task: null };
}

/** O que fica depois de guardar tudo: os mesmos campos, prontos para guardar de novo, sem a tarefa que já nasceu. */
export function afterSaving(draft: Draft, artifactId: string, id: string = crypto.randomUUID()): Draft {
  const { savedArtifactId: _done, ...rest } = draft;
  return { ...rest, id, task: null, saved: { artifactId, title: draft.title } };
}

/** As tags depois de acrescentar o que foi digitado: separa por vírgula, tira o `#` e as repetidas, em minúsculas como o app guarda. */
export function withTags(tags: readonly string[], typed: string): string[] {
  const added = typed.split(",").map((tag) => tag.trim().replace(/^#+/, "").trim().toLowerCase().slice(0, TAG_MAX)).filter(Boolean);
  return [...new Set([...tags, ...added])].slice(0, TAGS_MAX);
}

/**
 * Os metadados que vão para a API. Vazios (`{}`), apagam os que já estavam guardados: só quando a página trouxe algum e a
 * pessoa apagou todos. Se nada foi lido, o campo nem vai, e os guardados ficam.
 */
function metadataInputOf(draft: Draft): { metadata?: SavedContentMetadata } {
  const metadata = metadataOf(draft) ?? (draft.content.metadata ? {} : undefined);
  return metadata ? { metadata } : {};
}

/** O corpo de `POST /api/tasks/daily-reading`, só com os campos do contrato: a API recusa campo que não conhece. */
export function readingInputOf(draft: Draft): DailyReadingInput {
  if (draft.content.kind === "video") throw new Error("A video is not saved as a page");
  const { url, title, markdown, siteName } = draft.content;
  return {
    url,
    title: oneLine(draft.title, TITLE_MAX) ?? title,
    markdown,
    ...(siteName ? { siteName } : {}),
    tags: draft.tags,
    ...metadataInputOf(draft),
  };
}

/** O corpo de `POST /api/tasks/transcription-requests`. Sem título, o documento leva o do vídeo quando a transcrição chega. */
export function transcriptionInputOf(draft: Draft): TranscriptionRequestInput {
  const title = oneLine(draft.title, TITLE_MAX);
  return { url: draft.content.url, ...(title ? { title } : {}), tags: draft.tags, ...metadataInputOf(draft) };
}

/** O que muda no artefato que esta aba já guardou: as tags e os metadados ficam como estão nela, e o nome só vai se ela o mudou. */
export function savedChangesOf(draft: Draft): SavedChanges {
  const name = draft.title === draft.saved?.title ? undefined : oneLine(draft.title, TITLE_MAX);
  return { ...(name ? { name } : {}), tags: draft.tags, metadata: metadataOf(draft) ?? {} };
}

/** O corpo de `POST /api/tasks`: a tarefa a fazer com o artefato que acabou de ser guardado. */
export function taskInputOf(draft: Draft, task: DraftTask, artifactId: string): CreateTaskInput {
  const startsAt = task.startsAt ? new Date(task.startsAt) : null;
  return {
    name: oneLine(task.name, TITLE_MAX) ?? defaultTaskName(draft),
    status: "todo",
    artifactIds: [artifactId],
    ...(startsAt && !Number.isNaN(startsAt.getTime()) ? { startedAt: startsAt.toISOString() } : {}),
    ...(task.projectId ? { projectId: task.projectId } : {}),
  };
}

/** O nome sugerido para a tarefa: o que fazer com o que foi guardado. */
export function defaultTaskName(draft: Pick<Draft, "title" | "content">): string {
  const verb = draft.content.kind === "video" ? "Assistir" : "Ler";
  return `${verb}: ${oneLine(draft.title, TITLE_MAX - 12) ?? new URL(draft.content.url).hostname.replace(/^www\./, "")}`;
}
