"use client";

import type { RequestDto, TaskSituation } from "@repo/contracts";
import { useState } from "react";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskSituationGlyph, situationNames, situationOptions } from "@/components/tasks/task-situation";
import { TaskStatusGlyph } from "@/components/tasks/task-status-glyph";
import { setConversationReview } from "@/lib/api/requests";
import { TaskChoice } from "./TaskChoice";
import styles from "./task-detail.module.css";

interface ChatConversationHeaderProps {
  request: RequestDto;
  /** A conversa com a situação nova: a mudança aparece na hora e é desfeita quando a gravação falha. */
  onRequestChange: (request: RequestDto) => void;
}

const SITUATION_FAILURE = "Não foi possível mudar a situação. Tente novamente.";

/**
 * O topo do detalhe da conversa: o código `chat`, o título e uma linha com o controle de situação na ponta esquerda
 * (só com o turno terminado) e o status do último turno na direita. É o mesmo desenho do topo da tarefa de agente, mas
 * lê e grava só pela conversa: a situação vai por `PUT /api/requests/:id/skip-review` (a escolha da conversa, a mesma
 * dos ícones Revisada e Guardada do chat), nunca por `/api/tasks`, porque o id da conversa não é de uma tarefa.
 */
export function ChatConversationHeader({ request, onRequestChange }: ChatConversationHeaderProps) {
  const [failed, setFailed] = useState(false);
  const situation = request.situation;

  async function change(next: TaskSituation) {
    if (!situation) return;
    setFailed(false);
    onRequestChange({ ...request, situation: next });
    try {
      const saved = await setConversationReview(request.id, next);
      onRequestChange({
        ...request,
        skipReview: saved.skipReview,
        bookmarked: saved.bookmarked,
        situation: saved.situation ?? next,
      });
    } catch {
      onRequestChange({ ...request, situation });
      setFailed(true);
    }
  }

  return (
    <header className={styles.header}>
      <TaskKindMark kind="chat" tone="brand" />
      <h1 className={styles.title}>{request.title}</h1>
      <div className={styles.chips}>
        {situation ? (
          <TaskChoice<TaskSituation>
            value={situation}
            ariaLabel={`${situationNames[situation]}. Mudar situação`}
            listLabel="Situação da tarefa"
            options={situationOptions()}
            trigger={
              <>
                <span aria-hidden className={styles.glyph}><TaskSituationGlyph situation={situation} size={18} /></span>
                {situationNames[situation]}
              </>
            }
            onChange={(next) => void change(next)}
          />
        ) : null}
        <span className={styles.agentStatus}>
          {agentStatusNames[request.status]}
          <span aria-hidden className={styles.glyph}><TaskStatusGlyph actor="agent" status={request.status} size={16} /></span>
        </span>
      </div>
      {failed ? <p role="alert" className={styles.situationFailure}>{SITUATION_FAILURE}</p> : null}
    </header>
  );
}
