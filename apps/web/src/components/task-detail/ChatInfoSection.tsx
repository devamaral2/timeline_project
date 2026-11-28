"use client";

import type { ModelProvider, RequestDto, TaskDto } from "@repo/contracts";
import { useState } from "react";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { ProviderMark, providerNames } from "@/components/hub/provider-marks";
import { ProjectLine } from "@/components/projects/project-line";
import { HermesBot } from "@/components/ui/hermes-bot";
import { setConversationSkipReview } from "@/lib/api/requests";
import { whenLabel } from "@/lib/notes/notes-model";
import { useNow } from "@/lib/tasks/use-now";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import { momentLabel } from "@/lib/tasks/task-read-model";
import styles from "./chat-task-detail.module.css";

/**
 * O provedor da conversa: o do modo modelo vem da escolha do primeiro turno; o Hermes roda pelo OpenRouter (a marca é a
 * dele, com o robô do Hermes ao lado); o assistente da agenda roda nos agentes do servidor, que são da Anthropic.
 */
function providerOf(task: TaskDto): ModelProvider {
  if (task.hermes) return "openrouter";
  return task.model?.provider ?? "anthropic";
}

const REVIEW_FAILURE = "Não foi possível mudar a opção. Tente novamente.";

/**
 * A seção "Informações" da tarefa `chat`: provedor, criada, atualizada, projeto, tags e a chave "Pular revisão". A chave
 * nasce ligada (cada turno termina revisado). Desligar põe a situação em "para revisar" na hora, se o turno terminou; a
 * mudança aparece antes da gravação e é desfeita se ela falhar. `onRequestChange` devolve ao detalhe o pedido novo.
 */
export function ChatInfoSection({ task, request, onRequestChange }: { task: TaskDto; request: RequestDto; onRequestChange: (request: RequestDto) => void }) {
  const now = useNow();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const skipReview = request.skipReview !== false;

  async function toggle() {
    if (saving) return;
    const next = !skipReview;
    const before = request;
    setSaving(true);
    setFailed(false);
    // Desligar com o turno terminado manda a conversa para revisar na hora; com o turno em andamento, só a opção muda.
    onRequestChange({ ...request, skipReview: next, ...(!next && !isOpenRequest(request.status) ? { situation: "to_review" as const } : {}) });
    try {
      await setConversationSkipReview(task.id, next);
    } catch {
      onRequestChange(before);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const provider = providerOf(task);
  const moment = (instant: string) => (now ? whenLabel(instant, now) : momentLabel(instant));

  return (
    <DetailSection title="Informações" labelId="chat-info">
      <DetailFacts label="Informações">
        <DetailFact label="Provedor">
          <span className={styles.provider}>
            <ProviderMark provider={provider} aria-hidden />
            {task.hermes ? (
              <span role="img" aria-label="Conversa com o Hermes" className={styles.hermes}>
                <HermesBot plain />
              </span>
            ) : null}
            {providerNames[provider]}
          </span>
        </DetailFact>
        <DetailFact label="Criada">{moment(task.createdAt)}</DetailFact>
        <DetailFact label="Atualizada">{isOpenRequest(request.status) ? "agora" : moment(task.updatedAt)}</DetailFact>
        <DetailFact label="Projeto"><ProjectLine project={task.project} /></DetailFact>
        <DetailFact label="Tags">
          {task.tags.length > 0 ? <span className={styles.tags}>{task.tags.map((tag) => `#${tag}`).join(" ")}</span> : <span className={styles.tags}>sem tags</span>}
        </DetailFact>
        <div className={styles.switchRow}>
          <div className={styles.switchText}>
            <label htmlFor="chat-skip-review">Pular revisão</label>
            <span>{skipReview ? "Cada turno termina revisado." : "Cada turno termina para revisar."}</span>
          </div>
          <button
            id="chat-skip-review"
            type="button"
            role="switch"
            aria-checked={skipReview}
            className={styles.switch}
            disabled={saving}
            onClick={() => void toggle()}
          >
            <span aria-hidden className={styles.knob} />
          </button>
        </div>
      </DetailFacts>
      {failed ? <p role="alert" className={styles.reviewFailure}>{REVIEW_FAILURE}</p> : null}
    </DetailSection>
  );
}
