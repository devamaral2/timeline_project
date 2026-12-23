"use client";

import type { ModelOptionsDto, ModelSelection } from "@repo/contracts";
import { type RefObject, useCallback, useEffect, useId, useMemo, useState } from "react";
import { ChatModelPicker } from "@/components/model-picker/chat-model-picker";
import type { ModelSelectionControls } from "@/lib/agent-chat/model-selection-store";
import styles from "./model-picker.module.css";

/**
 * A escolha do modelo nos campos do Hermes: o seletor (`components/model-picker`) por cima da tela. O campo não mostra o
 * modelo (canvas "Input do detalhe da entidade"): a folha abre quando se envia `/model` (`isModelCommand`). `useModelPicker`
 * guarda se está aberta e o `HermesComposer` a monta.
 */

/** A escolha de um campo: o que o servidor oferece, se a folha está aberta e como abri-la e fechá-la. */
export interface ModelPickerState {
  /** O que o servidor oferece e a escolha atual; `null` quando não há o que escolher (o `/model` não abre nada). */
  choice: { options: ModelOptionsDto; selection: ModelSelection } | null;
  open: boolean;
  /** Abre a folha (o `/model`). */
  show: () => void;
  close: () => void;
  panelId: string;
  controls: ModelSelectionControls;
  /** O texto do campo, que recebe o foco quando a folha fecha. */
  returnFocus: RefObject<HTMLElement | null>;
  /** O menu dos agentes; a edição de um item roda sem eles. */
  agents: boolean;
}

/**
 * A escolha de um campo. Lê as opções do servidor quando o campo aparece. Sem o modo modelo neste ambiente, `choice`
 * é `null`.
 */
export function useModelPicker(
  controls: ModelSelectionControls,
  { returnFocus, agents = true }: { returnFocus: RefObject<HTMLElement | null>; agents?: boolean },
): ModelPickerState {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { options, selection, load } = controls;
  const choice = useMemo(() => (options && selection ? { options, selection } : null), [options, selection]);
  const shown = choice !== null;

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!shown) setOpen(false);
  }, [shown]);

  const close = useCallback(() => setOpen(false), []);
  const show = useCallback(() => setOpen(true), []);

  return { choice, open, show, close, panelId, controls, returnFocus, agents };
}

/** A folha da escolha, montada só enquanto está aberta: cada abertura começa na Conversa e com a busca vazia. */
export function ModelSheet({ picker }: { picker: ModelPickerState }) {
  if (!picker.choice || !picker.open) return null;
  return <ChatModelPicker picker={picker} options={picker.choice.options} selection={picker.choice.selection} />;
}

/** O rodapé de uma resposta do modo modelo: "sonnet 5.5 · médio · anthropic". */
export function ModelFooter({ text }: { text: string }) {
  return <div className={styles.answerModel}>{text}</div>;
}
