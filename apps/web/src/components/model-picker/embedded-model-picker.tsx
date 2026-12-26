"use client";

import { currentModelOptions, useModelSelection, type ModelSelectionControls } from "@/lib/agent-chat/model-selection-store";
import { rememberTarget, targetMemory } from "@/lib/model-picker/person-agents-store";
import { type PickerTarget, sentSelection, storedView } from "@/lib/model-picker/rules";
import type { ModelOptionsDto, ModelProvider, ModelSelection } from "@repo/contracts";
import { useEffect, useRef, useState } from "react";
import { useComputerPicker } from "@/lib/machines/use-computer-picker";
import { ModelPickerSheet } from "./model-picker-sheet";

export interface EmbeddedModelPickerProps {
  /** De quem é o modelo. `key` separa o que a pessoa pediu nele (o id do agente, "default"). */
  target: PickerTarget & { key: string };
  value: ModelSelection | null;
  /** Os provedores que o Roteador e o Verificador aceitam (`RouterModelDto.providers`). */
  privateProviders?: readonly ModelProvider[];
  /** Por cima de uma ficha: sem o atalho para Provedores, que a perderia. */
  staysOnPage?: boolean;
  /** Ao fechar: o modelo escolhido (`null` sem modelo próprio), ou nada quando a pessoa não escolheu. Quem abriu grava. */
  onClose: (result?: { model: ModelSelection | null }) => void;
}

/**
 * O seletor preso a um alvo, para a ficha de um agente, o Roteador e o modelo padrão: não grava nada, devolve a escolha a quem
 * o abriu. Sem opções para mostrar (nenhum provedor ligado, ou a leitura falhou) ele se fecha sozinho, sem escolha, e quem o
 * abriu diz por quê (`currentModelOptions()` é `null`).
 */
export function EmbeddedModelPicker(props: EmbeddedModelPickerProps) {
  const controls = useModelSelection();
  const { load, options } = controls;
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    let mounted = true;
    void load().then(() => {
      if (mounted && !currentModelOptions()) close.current();
    });
    return () => {
      mounted = false;
    };
  }, [load]);
  return options ? <Embedded {...props} controls={controls} options={options} /> : null;
}

function Embedded({ target, value, privateProviders = [], staysOnPage, onClose, controls, options }: EmbeddedModelPickerProps & {
  controls: ModelSelectionControls;
  options: ModelOptionsDto;
}) {
  const computer = useComputerPicker();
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
      computer={computer}
      staysOnPage={staysOnPage}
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
