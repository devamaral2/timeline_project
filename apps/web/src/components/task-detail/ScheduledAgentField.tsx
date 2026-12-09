"use client";

import type { AgentOptionDto, AgentProfileName } from "@repo/contracts";
import { useEffect, useState } from "react";
import { EditRow, EditSelect, editStyles as edit } from "@/components/edit/edit-parts";
import { getAgentOptions } from "@/lib/api/requests";
import { AUTO_AGENT, type AgentChoice, agentChoiceOf, agentOfChoice } from "@/lib/tasks/agent-profile";

/**
 * Os perfis que a API deixa esta pessoa escolher. Enquanto a leitura não chega, ou se ela falha, a lista é vazia e o
 * seletor não aparece: o agente já gravado na tarefa não se perde por isso (quem grava manda o que o formulário guarda).
 */
export function useAgentOptions(): AgentOptionDto[] {
  const [options, setOptions] = useState<AgentOptionDto[]>([]);
  useEffect(() => {
    let current = true;
    getAgentOptions().then(
      (agents) => current && setOptions(agents),
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);
  return options;
}

interface ScheduledAgentFieldProps {
  options: AgentOptionDto[];
  value: AgentProfileName | undefined;
  disabled?: boolean;
  onChange: (agent: AgentProfileName | undefined) => void;
}

/**
 * A linha "Agente" do formulário da tarefa agendada: um dos perfis da API ou "Escolher pelo pedido", que deixa a execução
 * seguir o despacho de sempre. Sem perfil nenhum neste ambiente, não aparece.
 */
export function ScheduledAgentField({ options, value, disabled = false, onChange }: ScheduledAgentFieldProps) {
  if (options.length === 0) return null;
  const choices: { value: AgentChoice; label: string }[] = [
    { value: AUTO_AGENT, label: "Escolher pelo pedido" },
    ...options.map((option) => ({ value: option.name, label: option.label })),
  ];
  return (
    <EditRow label="Agente" htmlFor="scheduled-agent">
      <div className={edit.rowControls}>
        <EditSelect<AgentChoice>
          id="scheduled-agent"
          label="Agente"
          control
          value={agentChoiceOf(value)}
          options={choices}
          disabled={disabled}
          onChange={(choice) => onChange(agentOfChoice(choice))}
        />
      </div>
    </EditRow>
  );
}
