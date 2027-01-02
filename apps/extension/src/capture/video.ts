import type { SavedContentMetadata } from "@repo/contracts";
import { metadataOf, oneLine } from "./metadata";

/** O que a extensão leu de um vídeo do YouTube. O texto vem depois, da transcrição. */
export interface CapturedVideo {
  kind: "video";
  /** O endereço canônico do vídeo. */
  url: string;
  /** Ausente quando a página do vídeo não pôde ser lida: o documento leva o nome do vídeo quando a transcrição chega. */
  title?: string;
  metadata?: SavedContentMetadata;
}

const TITLE_MAX = 300;

/** O primeiro parágrafo da descrição: o resto costuma ser link, patrocínio e capítulos. */
function firstParagraph(text: string): string {
  return text.trim().split(/\n\s*\n/)[0] ?? "";
}

/** A descrição inteira, que só existe nos dados do player; a da `<meta>` vem cortada. */
function descriptionOf(html: string): string | undefined {
  const literal = /"shortDescription":("(?:\\.|[^"\\])*")/.exec(html)?.[1];
  if (!literal) return undefined;
  try {
    return JSON.parse(literal) as string;
  } catch {
    return undefined;
  }
}

/** Lê a página `watch` de um vídeo. `null` quando ela não é a do vídeo `videoId`. */
export function readVideo(html: string, videoId: string, url: string): CapturedVideo | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const content = (selector: string) => doc.querySelector(selector)?.getAttribute("content") ?? undefined;
  if (content('meta[itemprop="identifier"]') !== videoId && !html.includes(`"videoDetails":{"videoId":"${videoId}"`)) return null;
  const title = oneLine(content('meta[property="og:title"]') ?? content('meta[name="title"]'), TITLE_MAX);
  const metadata = metadataOf({
    author: content('[itemprop="author"] [itemprop="name"]'),
    publishedOn: content('meta[itemprop="datePublished"]') ?? content('meta[itemprop="uploadDate"]'),
    summary: firstParagraph(descriptionOf(html) ?? content('meta[property="og:description"]') ?? ""),
  });
  return { kind: "video", url, ...(title ? { title } : {}), ...(metadata ? { metadata } : {}) };
}

/**
 * O vídeo da aba. O YouTube troca de vídeo sem recarregar a página, e as `<meta>` ficam as do primeiro: por isso a página do
 * vídeo é pedida de novo, na mesma origem, e só vale se for a dele. Sem ela, fica só o endereço.
 */
export async function captureVideo(url: string, videoId: string, fetchImpl: typeof fetch = fetch): Promise<CapturedVideo> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    const video = response.ok ? readVideo(await response.text(), videoId, url) : null;
    if (video) return video;
  } catch {
    // Sem rede ou bloqueado: o pedido de transcrição só precisa do endereço.
  }
  return { kind: "video", url };
}
