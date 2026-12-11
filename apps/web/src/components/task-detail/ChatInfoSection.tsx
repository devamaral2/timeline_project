"use client";

import type { RequestDto, TaskDto } from "@repo/contracts";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { ModelName } from "@/components/detail/model-facts";
import { HermesAgentMark } from "@/components/hub/hermes-agent-mark";
import { ProviderMark, providerNames } from "@/components/hub/provider-marks";
import { ProjectDetailLink } from "@/components/projects/ProjectDetailLink";
import { agentLabelsOf } from "@/lib/agent-chat/agent-label";
import { LOCAL_ROUTE_NAME } from "@/lib/tasks/local-chat";
import { type ConversationModel, modelKey, modelsOf } from "@/lib/tasks/chat-conversation";
import styles from "./chat-task-detail.module.css";

/** Um modelo: o Hermes, quando foi ele, a marca do provedor, que o nomeia para quem não a vê, e o nome do modelo. */
function UsedModel({ provider, model, hermes }: ConversationModel) {
  return (
    <li className={styles.model}>
      {hermes ? <HermesAgentMark /> : null}
      <span className={styles.modelMark} role="img" aria-label={providerNames[provider]}>
        <ProviderMark provider={provider} />
      </span>
      <ModelName provider={provider} model={model} />
    </li>
  );
}

/**
 * A seção "Informações" da tarefa `chat`: rota (só no chat local), modelos, projeto e tags. Cada mensagem é um pedido, então uma conversa pode ter
 * vários modelos, de provedores diferentes: um por linha. Sem saber de nenhum, a linha some. As datas ficam no Registro,
 * no fim. A escolha de revisão da conversa (Revisada ou Guardada) não mora aqui: ela está embaixo da última resposta do
 * chat (ADR 0026); a situação aparece no topo.
 */
export function ChatInfoSection({ userId, task, request }: { userId: string; task: TaskDto; request: RequestDto }) {
  const models = modelsOf(request);
  const agents = agentLabelsOf(request.turns ?? []);

  return (
    <DetailSection title="Informações" labelId="chat-info">
      <DetailFacts label="Informações">
        {task.local ? <DetailFact label="Rota">{LOCAL_ROUTE_NAME}</DetailFact> : null}
        {agents.length > 0 ? (
          <DetailFact label="Agentes">
            <ul className={styles.agents} aria-label="Agentes que responderam">
              {agents.map((label) => <li key={label}>{label}</li>)}
            </ul>
          </DetailFact>
        ) : null}
        {models.length > 0 ? (
          <DetailFact label="Modelos">
            <ul className={styles.models} aria-label="Modelos usados">
              {models.map((used) => <UsedModel key={modelKey(used)} {...used} />)}
            </ul>
          </DetailFact>
        ) : null}
        <DetailFact label="Projeto"><ProjectDetailLink userId={userId} project={task.project} from={`/${userId}/tarefas/${task.id}`} /></DetailFact>
        <DetailFact label="Tags">
          {task.tags.length > 0 ? <span className={styles.tags}>{task.tags.map((tag) => `#${tag}`).join(" ")}</span> : <span className={styles.tags}>sem tags</span>}
        </DetailFact>
      </DetailFacts>
    </DetailSection>
  );
}
