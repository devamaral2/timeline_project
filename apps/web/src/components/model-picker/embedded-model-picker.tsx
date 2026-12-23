"use client";

import { useModelSelection, type ModelSelectionControls } from "@/lib/agent-chat/model-selection-store";
import { rememberTarget, targetMemory } from "@/lib/model-picker/person-agents-store";
import { type PickerTarget, sentSelection, storedView } from "@/lib/model-picker/rules";
import type { ModelOptionsDto, ModelProvider, ModelSelection } from "@repo/contracts";
import { useEffect, useState } from "react";
import { ModelPickerSheet } from "./model-picker-sheet";

export interface EmbeddedModelPickerProps {
  /** De quem é o modelo. `key` separa o que a pessoa pediu nele (o id do agente, "default"). */
  target: PickerTarget & { key: string };
  value: ModelSelection | null;
  /** Os provedores que o Roteador e o Verificador aceitam (`RouterModelDto.providers`). */
  privateProviders?: readonly ModelProvider[];
  /** Ao fechar: o modelo escolhido (`null` sem modelo próprio), ou nada quando a pessoa não escolheu. Quem abriu grava. */
  onClose: (result?: { model: ModelSelection | null }) => void;
}

/**
 * O seletor preso a um alvo, para a ficha de um agente e o modelo padrão: não grava nada, devolve a escolha a quem o abriu.
 * Sem opções lidas (nenhum provedor ligado) não desenha nada.
 */
export function EmbeddedModelPicker(props: EmbeddedModelPickerProps) {
  const controls = useModelSelection();
  const { load, options } = controls;
  useEffect(() => {
    void load();
  }, [load]);
  return options ? <Embedded {...props} controls={controls} options={options} /> : null;
}

function Embedded({ target, value, privateProviders = [], onClose, controls, options }: EmbeddedModelPickerProps & {
  controls: ModelSelectionControls;
  options: ModelOptionsDto;
}) {
  const [draft, setDraft] = useState(() => ({ ...storedView(value, options.companies, targetMemory(target.key)), changed: false }));
  const { asked, memory, changed } = draft;
  const conversation = controls.selection && sentSelection(controls.selection, options.companies, controls.memory);

  return (
    <ModelPickerSheet
      target={target}
      options={options}
      privateProviders={privateProviders}
      asked={asked}
      memory={memory}
      conversation={conversation}
      favorites={controls.favorites}
      onChange={(next, nextMemory) => setDraft({ asked: next, memory: nextMemory, changed: true })}
      onToggleFavorite={controls.toggleFavorite}
      onClose={() => {
        if (!changed) return onClose();
        rememberTarget(target.key, asked ? { ...memory, effort: asked.effort } : memory);
        onClose({ model: asked && sentSelection(asked, options.companies, memory) });
      }}
    />
  );
}
