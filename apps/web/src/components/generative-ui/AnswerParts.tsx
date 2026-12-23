"use client";

import { splitAnswer } from "@repo/generative-ui/answer";
import dynamic from "next/dynamic";
import { Fragment, type ReactNode, useMemo } from "react";

// O desenho das telas (o parser, o Zod e os componentes) so e baixado quando uma resposta traz uma.
const GeneratedUi = dynamic(() => import("./GeneratedUi"), { ssr: false });

interface AnswerPartsProps {
  text: string;
  /** Como o lugar mostra o texto da resposta: markdown no chat, texto corrido no registro da execucao. */
  renderText: (text: string) => ReactNode;
  /** A resposta ainda esta chegando: o bloco aberto e uma tela pela metade, e nao um erro. */
  streaming?: boolean;
  /** Manda uma mensagem pela pessoa; ausente, os botoes e formularios ficam desligados. */
  onSend?: (text: string) => void;
}

/** A resposta do agente em ordem: o texto como o lugar o mostra e as telas desenhadas. */
export function AnswerParts({ text, renderText, streaming = false, onSend }: AnswerPartsProps) {
  const parts = useMemo(() => splitAnswer(text), [text]);
  return parts.map((part, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: os pedacos so crescem pelo fim; a posicao e a identidade.
    <Fragment key={index}>
      {part.kind === "text" ? renderText(part.source) : <GeneratedUi program={part.source} streaming={streaming && !part.closed} onSend={onSend} />}
    </Fragment>
  ));
}
