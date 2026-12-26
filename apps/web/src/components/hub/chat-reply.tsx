"use client";

import type { ProjectDto, TurnOptionDto } from "@repo/contracts";
import { useEffect } from "react";
import { AgentIcon, type AgentIconId } from "@/components/marks/agent-icon";
import { ProjectLine } from "@/components/projects/project-line";
import { REPLY_TEXTS } from "@/lib/agent-chat/chat-replies";
import { loadPersonAgents, usePersonAgentsState } from "@/lib/model-picker/person-agents-store";
import styles from "./chat-reply.module.css";

/** Quem respondeu, no alto da resposta: o ícone e o nome do agente, da Conversa ou do Roteador, e o projeto da conversa. */
export function ReplyHeader({ name, icon, project }: { name: string; icon: AgentIconId; project?: ProjectDto }) {
  return (
    <div className={styles.header} data-reply-by>
      <AgentIcon icon={icon} size={20} />
      <span>{name}</span>
      {project ? <ProjectLine project={project} markFirst /> : null}
    </div>
  );
}

interface RouterQuestionProps {
  question: string;
  options: readonly TurnOptionDto[];
  /** O texto com que a pergunta foi respondida; `undefined` enquanto espera. */
  reply: string | undefined;
  /** Toca numa opção; ausente quando ela não pode mais ser tocada (respondida, ou outro envio em andamento). */
  onAnswer?: (option: TurnOptionDto) => void;
}

/**
 * A pergunta do Roteador (spec #509): o texto e as respostas prontas, com quem atende cada uma. Respondida, as opções ficam
 * como histórico, com a escolhida marcada. Elas se desligam por `aria-disabled`, para o foco do teclado ficar onde estava.
 */
export function RouterQuestion({ question, options, reply, onAnswer }: RouterQuestionProps) {
  return (
    <>
      <p className={styles.question}>{question}</p>
      <fieldset className={styles.options} aria-label={REPLY_TEXTS.options}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            className={styles.option}
            aria-disabled={onAnswer ? undefined : true}
            aria-pressed={reply === undefined ? undefined : option.text.trim() === reply}
            onClick={() => onAnswer?.(option)}
          >
            <AgentIcon icon={option.agent?.icon ?? "conversation"} size={22} />
            <span className={styles.text}>{option.text}</span>
            <span className={styles.who}>{option.agent?.name ?? REPLY_TEXTS.conversation}</span>
          </button>
        ))}
      </fieldset>
    </>
  );
}

/**
 * A linha de status enquanto o Roteador escolhe: o ícone dele, o texto e os agentes que recebem pedidos, que olham em
 * fila. A fila é só desenho: o leitor de tela ouve o texto, uma vez.
 */
export function ChoosingAgent() {
  const { data } = usePersonAgentsState();
  useEffect(() => {
    void loadPersonAgents();
  }, []);
  const receivers = data?.agents.filter((agent) => agent.kind === "receiver") ?? [];
  return (
    <>
      <AgentIcon icon="router" size={20} className={styles.router} />
      <span className={styles.choosing}>{REPLY_TEXTS.choosing}</span>
      <span className={styles.lookers} aria-hidden>
        {receivers.map((agent, index) => (
          // O desenho tem quatro atrasos; do quinto em diante a fila recomeça.
          <AgentIcon key={agent.id} icon={agent.icon} size={20} style={{ animationDelay: `${(index % 4) * 0.4}s` }} />
        ))}
      </span>
    </>
  );
}
