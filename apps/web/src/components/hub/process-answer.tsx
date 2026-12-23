import type { RequestDto } from "@repo/contracts";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import { turnAnswered, turnRunning } from "@/lib/agent-chat/chat-turns";
import { ChatAnswer } from "./chat-answer";
import { EntityRows, requestEntityRef } from "./entity-rows";
import { ScheduledTaskCards } from "./scheduled-task-cards";
import styles from "@/components/shell/shell.module.css";

interface ProcessAnswerProps {
  /** `null` até o servidor responder o primeiro estado. */
  request: RequestDto | null;
  /** Para onde leva cada registro criado ou alterado; sem ela, as linhas sao so texto. */
  entityHref?: (entity: AgentChatEntityRef) => string | undefined;
  onOpenEntity?: () => void;
  /** Envia a alternativa escolhida na resposta; ausente quando ela já não espera escolha. */
  onChoose?: (choice: string) => void;
  /** Para o cartão da tarefa agendada levar à thread dela. */
  userId?: string;
}

/**
 * O que um pedido por passos (ADR 003) deixa na conversa (canvas "Chat com o Hermes — conversa limpa", opção B).
 * Enquanto roda, nada: o passo atual vai na linha de status do campo e os demais ficam na aba "Processo". No fim, a
 * resposta lida como markdown, como a fala do agente (`ChatAnswer`), com as linhas da consulta quando houve uma, e a prévia de cada registro criado ou alterado.
 * Um pedido parado numa pergunta do agente (ADR 0046) mostra a pergunta, como a resposta.
 * Um pedido que falhou ou foi cancelado deixa só o que gravou antes de parar; o aviso é a mensagem de erro da conversa.
 */
export function ProcessAnswer({ request, entityHref, onOpenEntity, onChoose, userId }: ProcessAnswerProps) {
  if (!request || turnRunning(request)) return null;
  const result = request.steps.find((step) => step.result)?.result;
  const text = turnAnswered(request) ? request.message : undefined;
  const entities = request.entities.map(requestEntityRef);
  const scheduled = request.scheduledTasks ?? [];
  if (!text && !result && entities.length === 0 && scheduled.length === 0) return null;
  return (
    <li className={styles.chatBubble} data-role="assistant">
      {(text || result) && (
        <>
          {text && <ChatAnswer text={text} onChoose={onChoose} />}
          {result && <QueryResult result={result} />}
        </>
      )}
      <EntityRows entities={entities} entityHref={entityHref} onOpenEntity={onOpenEntity} />
      <ScheduledTaskCards tasks={scheduled} userId={userId} onOpen={onOpenEntity} />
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
