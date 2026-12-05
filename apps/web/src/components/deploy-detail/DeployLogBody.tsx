import type { RefObject } from "react";
import type { DeployLogLine } from "@/lib/deploy/deploy-log-model";
import styles from "./deploy-detail.module.css";

/**
 * O corpo do log, em mono sobre `--secondary`, com teto de altura e rolagem: uma linha por linha do log, com a coluna da
 * hora (só na primeira linha de cada pedaço) e os trechos no tom do tema (`data-tone`). Sem linhas, mostra a mensagem
 * (`message`): o que o estado da etapa diz quando não há log, numa região de status educada (só ela, nunca cada linha nova). Os trechos saem como texto do React, nunca como HTML.
 */
export function DeployLogBody({ lines, message, bodyRef, onScroll }: {
  lines: readonly DeployLogLine[];
  message: string | null;
  bodyRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
}) {
  return (
    <div className={styles.logBody} ref={bodyRef} onScroll={onScroll} data-log-body>
      {/* A região de status existe sempre (vazia ou não), para o leitor de tela anunciar a troca da mensagem; só ela é educada: o corpo e as linhas anexadas não anunciam. */}
      <div role="status">{lines.length === 0 && message !== null ? <p className={styles.logEmpty}>{message}</p> : null}</div>
      {lines.map((line, index) => (
        // A ordem das linhas nunca muda (o log só cresce no fim): o índice é uma chave estável.
        // biome-ignore lint/suspicious/noArrayIndexKey: lista só de anexar, sem reordenar nem remover
        <div key={index} className={styles.logLine} data-line data-cut={line.cut || undefined}>
          <span className={styles.logTime} data-time>{line.time}</span>
          <span className={styles.logLineText} data-text>
            {line.segments.map((segment, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: os trechos de uma linha não mudam de ordem
              <span key={at} data-tone={segment.tone}>{segment.text}</span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}
