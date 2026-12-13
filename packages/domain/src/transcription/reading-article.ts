import type { DailyReadingInput } from "@repo/contracts";

/**
 * O documento de uma pagina ou de um video na tarefa "Leitura diaria" (CONTEXT.md). Port, sem `apps/api`, do que o agente
 * precisa para pedir a transcricao de um video: a linha da fonte, pela qual a mesma pagina e reconhecida, e o nome.
 */

/** O nome da tarefa em que as paginas lidas no dia se juntam. */
export const DAILY_READING_TASK_NAME = "Leitura diária";

/** O que o documento diz ate a transcricao chegar. */
export const TRANSCRIPTION_QUEUED_TEXT = "Transcrição na fila";

const NAME_MAX = 200;

/** O que guarda o artefato de um video lido. */
export interface ReadingArticle {
  type: "youtube_transcript";
  name: string;
  /** A linha da fonte, uma linha em branco e o markdown da pagina. */
  body: string;
  /** O endereco como ele entra na linha da fonte: e por ele que o mesmo video e reconhecido. */
  sourceUrl: string;
}

/** "Leitura Diaria" e "leitura  diária" sao a mesma tarefa: sem acento, sem caixa e sem espaco sobrando. */
export function isDailyReadingName(name: string): boolean {
  return fold(name) === fold(DAILY_READING_TASK_NAME);
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** O endereco sem o trecho depois de `#` e com os parenteses codificados, para caber no destino de um link markdown. */
function readingSourceUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  parsed.hash = "";
  return parsed.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function linkLabel(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[\\[\]]/g, "\\$&");
}

function composeReadingArticle(input: DailyReadingInput): Omit<ReadingArticle, "type"> | null {
  const sourceUrl = readingSourceUrl(input.url);
  if (!sourceUrl) return null;
  const host = new URL(sourceUrl).hostname.replace(/^www\./, "");
  const site = linkLabel(input.siteName ?? "") || host;
  const byline = input.byline?.replace(/\s+/g, " ").trim();
  const source = `Fonte: [${site}](${sourceUrl})${byline ? ` · ${byline}` : ""}`;
  const name = input.title.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) || host;
  return { name, body: `${source}\n\n${input.markdown.trim()}\n`, sourceUrl };
}

const SOURCE_LINE = /^Fonte: \[(?:\\.|[^\]\\])*\]\(([^()\s]+)\)/;

/** O endereco da linha da fonte de um corpo montado por `composeReadingArticle`; `null` em qualquer outro texto. */
export function readingSourceOf(body: string): string | null {
  return SOURCE_LINE.exec(body)?.[1] ?? null;
}

/** O nome do documento ate a formatacao conhecer o titulo real do video. */
export const provisionalVideoTitle = (videoId: string): string => `Vídeo do YouTube (${videoId})`;

/** O documento de um video na Leitura diaria: a linha da fonte ("Fonte: [YouTube](endereco)") e o texto. */
export function composeVideoArticle(video: { url: string; videoId: string }, markdown: string): ReadingArticle | null {
  const article = composeReadingArticle({ url: video.url, title: provisionalVideoTitle(video.videoId), markdown, siteName: "YouTube" });
  return article && { ...article, type: "youtube_transcript" };
}
