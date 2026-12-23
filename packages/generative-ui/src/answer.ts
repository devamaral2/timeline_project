/**
 * Onde termina o texto e comeca a tela numa resposta do agente. Puro e sem dependencia, para quem so precisa do texto
 * (a linha da thread, o Android copia a regra em `domain/generativeui`) nao carregar o parser nem o Zod.
 */

/** A linguagem do bloco cercado em que o agente desenha a tela (o nome que a OpenUI usa). */
export const UI_FENCE = "openui-lang";

export interface AnswerPart {
  kind: "text" | "ui";
  source: string;
  /** `false` no bloco que ainda nao fechou: o agente esta escrevendo (ou parou no meio). */
  closed: boolean;
}

const OPENING = /^ {0,3}```\s*openui(?:-lang)?\s*$/i;
const CLOSING = /^ {0,3}```\s*$/;
/** Qualquer outra cerca: o que esta dentro dela e codigo, mesmo que fale de OpenUI. */
const OTHER_FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** A resposta em pedacos, na ordem: markdown e telas. Um pedaco de texto so com espacos nao entra. */
export function splitAnswer(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let lines: string[] = [];
  let mode: "text" | "ui" = "text";
  let codeFence: string | null = null;

  const flush = (closed: boolean) => {
    const source = lines.join("\n").trim();
    if (source) parts.push({ kind: mode, source, closed });
    lines = [];
  };

  for (const line of answer.split(/\r?\n/)) {
    if (mode === "ui") {
      if (CLOSING.test(line)) {
        flush(true);
        mode = "text";
      } else {
        lines.push(line);
      }
      continue;
    }
    if (codeFence === null && OPENING.test(line)) {
      flush(true);
      mode = "ui";
      continue;
    }
    const fence = OTHER_FENCE.exec(line)?.[1];
    if (fence) {
      if (codeFence === null) codeFence = fence;
      else if (fence[0] === codeFence[0] && fence.length >= codeFence.length && line.trim() === fence) codeFence = null;
    }
    lines.push(line);
  }
  flush(mode === "text");
  return parts;
}

/** So o texto da resposta, sem as telas: para onde nao cabe desenhar (uma linha de resumo, uma previa). */
export function answerText(answer: string): string {
  return splitAnswer(answer)
    .flatMap((part) => (part.kind === "text" ? [part.source] : []))
    .join("\n\n");
}
