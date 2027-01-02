import type { ArtifactType } from "@repo/contracts";

/**
 * O documento de um video na Leitura diaria, montado como o da API monta (`composeVideoArticle`, `composeReadingArticle`):
 * a API ainda o usa ate o corte dos pedidos de transcricao, e o worker nao importa a API, entao o formato e copiado aqui.
 * Qualquer mudanca no formato vale nos dois lugares ate a API deixar de montar o documento.
 */

/** O nome da tarefa em que as paginas lidas no dia se juntam. */
export const DAILY_READING_TASK_NAME = "Leitura diária";

const NAME_MAX = 200;

/** O que guarda o artefato de um video. */
export interface VideoArticle {
  type: Extract<ArtifactType, "youtube_transcript">;
  name: string;
  /** A linha da fonte, uma linha em branco e o markdown. */
  body: string;
  /** O endereco como ele entra na linha da fonte: e por ele que o mesmo documento e reconhecido. */
  sourceUrl: string;
  /** O nome que o documento tem ate aqui se a pessoa nao lhe deu outro. */
  provisionalName: string;
}

/** "Leitura Diaria" e "leitura  diária" são a mesma tarefa: sem acento, sem caixa e sem espaço sobrando. */
export function isDailyReadingName(name: string): boolean {
  return fold(name) === fold(DAILY_READING_TASK_NAME);
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** O endereco sem o trecho depois de `#`, com os parenteses codificados. `null` quando nao e `http(s)`. */
export function readingSourceUrl(url: string): string | null {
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

const SOURCE_LINE = /^Fonte: \[(?:\\.|[^\]\\])*\]\(([^()\s]+)\)/;

/** O endereco da linha da fonte de um corpo montado aqui; `null` em qualquer outro texto. */
export function readingSourceOf(body: string): string | null {
  return SOURCE_LINE.exec(body)?.[1] ?? null;
}

/** O nome do documento ate a formatacao conhecer o titulo real do video. */
export const provisionalVideoTitle = (videoId: string): string => `Vídeo do YouTube (${videoId})`;

/** O nome do documento quando o titulo do video ja e conhecido. */
export const videoDocumentTitle = (title: string): string => `Transcrição do vídeo ${title}`;

/**
 * O documento de um video: a linha da fonte ("Fonte: [YouTube](endereco)") e o texto. Sem `title`, o nome e o
 * provisorio. Lanca quando o endereco do pedido gravado deixou de ser `http(s)` (ele e sempre o canonico).
 */
export function composeVideoArticle(
  video: { url: string; videoId: string },
  markdown: string,
  extra: { title?: string; byline?: string } = {},
): VideoArticle {
  const sourceUrl = readingSourceUrl(video.url);
  if (!sourceUrl) throw new Error("O endereço do pedido de transcrição deixou de ser um endereço");
  const title = extra.title?.trim();
  const byline = extra.byline?.replace(/\s+/g, " ").trim();
  const source = `Fonte: [YouTube](${sourceUrl})${byline ? ` · ${byline}` : ""}`;
  const name = (title ? videoDocumentTitle(title) : provisionalVideoTitle(video.videoId)).replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
  return {
    type: "youtube_transcript", name, body: `${source}\n\n${markdown.trim()}\n`, sourceUrl, provisionalName: provisionalVideoTitle(video.videoId),
  };
}
