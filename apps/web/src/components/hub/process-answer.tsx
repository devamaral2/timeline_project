import type { ModelCompanyDto, RequestDto, TurnOptionDto } from "@repo/contracts";
import { useState } from "react";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import { REPLY_TEXTS, replierOf, replyFooter } from "@/lib/agent-chat/chat-replies";
import { type ChatTurnView, turnAnswered, turnRunning } from "@/lib/agent-chat/chat-turns";
import { ChatAnswer } from "./chat-answer";
import { ReplyHeader, RouterQuestion } from "./chat-reply";
import replyStyles from "./chat-reply.module.css";
import { EntityRows, requestEntityRef } from "./entity-rows";
import { ModelFooter } from "./model-picker";
import { ScheduledTaskCards } from "./scheduled-task-cards";
import styles from "@/components/shell/shell.module.css";

interface ProcessAnswerProps {
  /** `null` até o servidor responder o primeiro estado. */
  request: ChatTurnView | null;
  /** Para onde leva cada registro criado ou alterado; sem ela, as linhas sao so texto. */
  entityHref?: (entity: AgentChatEntityRef) => string | undefined;
  onOpenEntity?: () => void;
  /** Envia a alternativa escolhida na resposta; ausente quando ela já não espera escolha. */
  onChoose?: (choice: string) => void;
  /** Os modelos por empresa, que dão os nomes do rodapé. */
  companies?: readonly ModelCompanyDto[];
  /** Na pergunta do Roteador: o texto com que ela foi respondida; `undefined` enquanto espera. */
  reply?: string;
  /** Na pergunta do Roteador: ela ainda pode ser respondida nesta conversa. */
  awaiting?: boolean;
  /** Na pergunta do Roteador: toca numa opção; ausente quando ela não pode ser tocada. */
  onAnswer?: (option: TurnOptionDto) => void;
  /** Para o cartão da tarefa agendada levar à thread dela. */
  userId?: string;
}

/**
 * O que um pedido por passos (ADR 003) deixa na conversa (canvas "Chat com o Hermes — conversa limpa", opção B).
 * Enquanto roda, nada: o passo atual vai na linha de status do campo e os demais ficam na aba "Processo". No fim, quem
 * respondeu, a resposta lida como markdown, como a fala do agente (`ChatAnswer`), com as linhas da consulta quando houve uma, e a prévia de cada registro criado ou alterado.
 * Um pedido parado numa pergunta do agente (ADR 0046) mostra a pergunta, como a resposta; a do Roteador traz as opções.
 * Embaixo, o modelo, o esforço e a conexão com que o turno respondeu.
 * Um pedido que falhou ou foi cancelado deixa só o que gravou antes de parar; o aviso é a mensagem de erro da conversa.
 */
export function ProcessAnswer({ request, entityHref, onOpenEntity, onChoose, companies = [], reply, awaiting, onAnswer, userId }: ProcessAnswerProps) {
  // Só a resposta que chega com a conversa à vista entra animada.
  const [fresh] = useState(() => !request || turnRunning(request));
  if (!request || turnRunning(request)) return null;
  const result = request.steps.find((step) => step.result)?.result;
  const answered = turnAnswered(request);
  const text = answered ? request.message : undefined;
  const entities = request.entities.map(requestEntityRef);
  const scheduled = request.scheduledTasks ?? [];
  if (!text && !result && entities.length === 0 && scheduled.length === 0) return null;
  const options = answered ? request.options : undefined;
  const footer = answered && !options && request.answeredBy ? replyFooter(companies, request.answeredBy) : undefined;
  return (
    <li className={fresh ? `${styles.chatBubble} ${replyStyles.fresh}` : styles.chatBubble} data-role="assistant">
      {answered && (text || result) ? <ReplyHeader {...replierOf(request)} project={request.project} /> : null}
      {text && options ? <RouterQuestion question={text} options={options} reply={reply} onAnswer={onAnswer} /> : null}
      {text && !options ? <ChatAnswer text={text} onChoose={onChoose} /> : null}
      {result && <QueryResult result={result} />}
      <EntityRows entities={entities} entityHref={entityHref} onOpenEntity={onOpenEntity} />
      <ScheduledTaskCards tasks={scheduled} userId={userId} onOpen={onOpenEntity} />
      {options && awaiting ? <ModelFooter text={REPLY_TEXTS.awaiting} /> : null}
      {footer ? <ModelFooter text={footer} /> : null}
    </li>
  );
}

/** As linhas de uma consulta, só para ler. */
export function QueryResult({ result }: { result: NonNullable<RequestDto["steps"][number]["result"]> }) {
  return (
    <section className={styles.processRows} aria-label="Resultado da consulta">
      {result.rows.length === 0 ? (
        <p>Nenhum resultado.</p>
      ) : (
        <table>
          <thead>
            <tr>{result.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
          </thead>
          <tbody>
            {result.rows.map((row, index) => (
              // As linhas nao tem id; a posicao e a identidade numa tabela so de leitura.
              // biome-ignore lint/suspicious/noArrayIndexKey: leitura apenas
              <tr key={index}>{row.map((cell, cellIndex) => <td key={`${index}:${cellIndex}`}>{cellText(cell)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
      {result.truncated && <p>Mostrando só as primeiras linhas.</p>}
    </section>
  );
}

function cellText(cell: unknown): string {
  if (cell === null || cell === undefined) return "";
  return typeof cell === "object" ? JSON.stringify(cell) : String(cell);
}
