"use client";

import type { ModelProvider, RequestDto, TaskDto } from "@repo/contracts";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { HermesChatMarks } from "@/components/hub/hermes-chat-marks";
import { ProviderMark, providerNames } from "@/components/hub/provider-marks";
import { ProjectLine } from "@/components/projects/project-line";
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

/**
 * A seção "Informações" da tarefa `chat`: provedor, criada, atualizada, projeto e tags. A escolha de revisão da conversa
 * (Revisada ou Guardada) não mora aqui: ela está embaixo da última resposta do chat (ADR 0026); a situação aparece no topo.
 */
export function ChatInfoSection({ task, request }: { task: TaskDto; request: RequestDto }) {
  const now = useNow();
  const provider = providerOf(task);
  const moment = (instant: string) => (now ? whenLabel(instant, now) : momentLabel(instant));

  return (
    <DetailSection title="Informações" labelId="chat-info">
      <DetailFacts label="Informações">
        <DetailFact label="Provedor">
          <span className={styles.provider}>
            {task.hermes ? (
              <HermesChatMarks botClassName={styles.hermes} />
            ) : (
              <ProviderMark provider={provider} aria-hidden />
            )}
            {providerNames[provider]}
          </span>
        </DetailFact>
        <DetailFact label="Criada">{moment(task.createdAt)}</DetailFact>
        <DetailFact label="Atualizada">{isOpenRequest(request.status) ? "agora" : moment(task.updatedAt)}</DetailFact>
        <DetailFact label="Projeto"><ProjectLine project={task.project} /></DetailFact>
        <DetailFact label="Tags">
          {task.tags.length > 0 ? <span className={styles.tags}>{task.tags.map((tag) => `#${tag}`).join(" ")}</span> : <span className={styles.tags}>sem tags</span>}
        </DetailFact>
      </DetailFacts>
    </DetailSection>
  );
}
