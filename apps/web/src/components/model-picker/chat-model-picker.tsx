"use client";

import { AgentForm } from "@/components/agents/agent-form";
import type { ModelPickerState } from "@/components/hub/model-picker";
import { ROUTER_TARGET, loadPersonAgents, rememberTarget, saveTargetModel, targetMemory, targetModel, usePersonAgentsState } from "@/lib/model-picker/person-agents-store";
import { findChoice, isRestricted, type PickerMemory, type PickerTarget, sentSelection, storedView } from "@/lib/model-picker/rules";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { agentPickerKind } from "@/lib/person-agents/form";
import type { ModelOptionsDto, ModelSelection, PersonAgentDto } from "@repo/contracts";
import { useCallback, useEffect, useState } from "react";
import type { AgentMenuItem } from "./agent-menu";
import { useComputerPicker } from "@/lib/machines/use-computer-picker";
import { ModelPickerSheet } from "./model-picker-sheet";

const CONVERSATION: PickerTarget & { key: string } = { key: "conversation", kind: "conversation", name: TEXTS.conversation, icon: "conversation" };
const ROUTER: PickerTarget & { key: string } = { key: ROUTER_TARGET, kind: "router", name: TEXTS.router, icon: "router" };

function agentTarget({ id, kind, name, icon, origin }: PersonAgentDto): PickerTarget & { key: string } {
  return { key: id, kind: agentPickerKind(kind), name, icon, origin };
}

/** O seletor por cima do chat: o menu troca entre a Conversa, o Roteador e os agentes. */
export function ChatModelPicker({ picker, options, selection }: { picker: ModelPickerState; options: ModelOptionsDto; selection: ModelSelection }) {
  const { controls, agents: withAgents } = picker;
  const { data, failed, unsaved } = usePersonAgentsState();
  const [role, setRole] = useState(CONVERSATION.key);
  // Só a Conversa escolhe um modelo do computador da pessoa (ADR 0093); o Roteador e os agentes só os veem.
  const computer = useComputerPicker(role === CONVERSATION.key);
  /** A ficha aberta pelo menu, por cima do seletor; `agent` nulo cria um. */
  const [form, setForm] = useState<{ agent: PersonAgentDto | null } | null>(null);
  const load = useCallback(() => void loadPersonAgents(), []);
  useEffect(() => {
    if (withAgents) load();
  }, [withAgents, load]);

  const conversation = sentSelection(selection, options.companies, controls.memory);
  const agent = data?.agents.find((entry) => entry.id === role);
  const target = role === ROUTER_TARGET ? ROUTER : agent ? agentTarget(agent) : CONVERSATION;
  const stored = target === CONVERSATION || !data ? null : targetModel(data, target.key);
  const view = target === CONVERSATION
    ? { asked: selection, memory: controls.memory }
    : storedView(stored, options.companies, targetMemory(target.key));

  function change(asked: ModelSelection | null, memory: PickerMemory) {
    if (target === CONVERSATION) {
      if (asked) controls.choose({ asked, memory });
      return;
    }
    rememberTarget(target.key, asked ? { ...memory, effort: asked.effort } : memory);
    const sent = asked ? sentSelection(asked, options.companies, memory) : null;
    if (JSON.stringify(sent) !== JSON.stringify(stored)) saveTargetModel(target.key, sent);
  }

  function item(entry: PickerTarget & { key: string }, when: string, asked: ModelSelection | null): AgentMenuItem {
    const choice = asked ? findChoice(options.companies, asked) : undefined;
    const without = isRestricted(entry.kind) ? TEXTS.appModel : TEXTS.followConversation;
    return {
      key: entry.key, name: entry.name, when, icon: entry.icon,
      company: choice?.company.id,
      modelName: asked ? (choice?.model.name ?? asked.model) : without,
    };
  }

  const members = (kinds: readonly PersonAgentDto["kind"][]) =>
    data?.agents.filter((entry) => kinds.includes(entry.kind)).map((entry) => item(agentTarget(entry), entry.when, entry.model)) ?? [];
  const menu = withAgents
    ? {
        groups: [
          [item(CONVERSATION, TEXTS.conversationWhen, conversation)],
          data ? [item(ROUTER, TEXTS.routerWhen, targetModel(data, ROUTER_TARGET)), ...members(["receiver"])] : [],
          members(["checker", "helper"]),
        ],
        status: data ? ("ready" as const) : failed ? ("failed" as const) : ("loading" as const),
        onRetry: load,
        onSelect: setRole,
        onCreate: () => setForm({ agent: null }),
        edit: agent && { name: agent.name, onEdit: () => setForm({ agent }) },
      }
    : undefined;

  const sheet = (
    <ModelPickerSheet
      id={picker.panelId}
      covered={form !== null}
      target={target}
      options={options}
      privateProviders={data?.router.providers ?? []}
      // Com um modelo do computador na conversa, o da lista não leva a marca de escolhido.
      asked={target === CONVERSATION && controls.local ? null : view.asked}
      memory={view.memory}
      conversation={conversation}
      favorites={controls.favorites}
      computer={computer}
      computerChosen={target === CONVERSATION ? controls.local : undefined}
      onPickComputer={target === CONVERSATION ? (row) => controls.chooseLocal({ machineId: row.machineId, modelId: row.modelId, name: row.name }) : undefined}
      error={unsaved.has(target.key) ? TEXTS.saveFailed : undefined}
      menu={menu}
      returnFocus={picker.returnFocus}
      onChange={change}
      onToggleFavorite={controls.toggleFavorite}
      onClose={picker.close}
      onLeave={picker.onLeave}
    />
  );

  return (
    <>
      {sheet}
      {form && data ? (
        <AgentForm
          agent={form.agent}
          data={data}
          // O seletor já é a escolha do modelo.
          withModel={false}
          onClose={() => setForm(null)}
          onSaved={(saved, created) => {
            setForm(null);
            if (created) setRole(saved.id);
          }}
          onRemoved={() => {
            setForm(null);
            setRole(CONVERSATION.key);
          }}
        />
      ) : null}
    </>
  );
}
