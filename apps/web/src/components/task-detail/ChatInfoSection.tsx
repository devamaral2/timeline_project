"use client";

import type { ModelProvider, RequestDto, TaskDto } from "@repo/contracts";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { ModelFacts } from "@/components/detail/model-facts";
import { HermesChatMarks } from "@/components/hub/hermes-chat-marks";
import { ProjectLine } from "@/components/projects/project-line";
import styles from "./chat-task-detail.module.css";

/**
 * Quem respondeu foi o Hermes: a conversa é dele ou o pedido por passos caiu nele. A escolha de modelo que o pedido
 * levou não vale ali, mesmo que o cartão da tarefa ainda a guarde.
 */
function answeredByHermes(task: TaskDto, request: RequestDto): boolean {
  return Boolean(task.hermes) || request.route === "hermes";
}

/**
 * O provedor da conversa: o do modo modelo vem da escolha do primeiro turno; o Hermes roda pelo OpenRouter (a marca é a
 * dele, com o robô do Hermes ao lado); o assistente da agenda roda nos agentes do servidor, que são da Anthropic.
 */
function providerOf(task: TaskDto, request: RequestDto): ModelProvider {
  if (answeredByHermes(task, request)) return "openrouter";
  return task.model?.provider ?? "anthropic";
}

/**
 * O modelo que respondeu: o da escolha. O do Hermes só o rastro diz. Sem um nem outro (o assistente da agenda sem
 * escolha, ou um rastro que não o traz) não se sabe, e a linha some.
 */
function modelOf(task: TaskDto, request: RequestDto): string | undefined {
  if (!answeredByHermes(task, request)) return task.model?.model;
  return request.trace?.fields.find((field) => field.label === "Modelo")?.value;
}

/**
 * A seção "Informações" da tarefa `chat`: provedor, modelo, projeto e tags. As datas ficam no Registro, no fim. A
 * escolha de revisão da conversa (Revisada ou Guardada) não mora aqui: ela está embaixo da última resposta do chat
 * (ADR 0026); a situação aparece no topo.
 */
export function ChatInfoSection({ task, request }: { task: TaskDto; request: RequestDto }) {
  const provider = providerOf(task, request);

  return (
    <DetailSection title="Informações" labelId="chat-info">
      <DetailFacts label="Informações">
        <ModelFacts
          provider={provider}
          model={modelOf(task, request)}
          mark={answeredByHermes(task, request) ? <HermesChatMarks botClassName={styles.hermes} /> : undefined}
        />
        <DetailFact label="Projeto"><ProjectLine project={task.project} /></DetailFact>
        <DetailFact label="Tags">
          {task.tags.length > 0 ? <span className={styles.tags}>{task.tags.map((tag) => `#${tag}`).join(" ")}</span> : <span className={styles.tags}>sem tags</span>}
        </DetailFact>
      </DetailFacts>
    </DetailSection>
  );
}
