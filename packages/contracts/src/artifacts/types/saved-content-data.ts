import type { TextData } from "./text-data";

/**
 * O que se sabe de uma página ou de um vídeo guardado, além do texto. O título é o nome do artefato, as tags são as dele, o
 * endereço é o da linha da fonte e o dia em que foi guardado é o `createdAt`: nada disso se repete aqui.
 */
export interface SavedContentMetadata {
  /** Quem assina o texto, ou o canal do vídeo. */
  author?: string;
  /** O dia da publicação, `AAAA-MM-DD`. */
  publishedOn?: string;
  /** O resumo que a pessoa guardou; nasce da descrição da própria página. */
  summary?: string;
}

/** O dado da página (`web_page`) e da transcrição (`youtube_transcript`): o texto em markdown e os metadados. */
export interface SavedContentData extends TextData {
  /** Numa edição, ausente não muda o que está guardado; um objeto substitui. */
  metadata?: SavedContentMetadata;
}
