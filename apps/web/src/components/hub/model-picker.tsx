"use client";

import type { ModelOptionsDto, ModelSelection } from "@repo/contracts";
import { type RefObject, useCallback, useEffect, useId, useMemo, useState } from "react";
import { ChatModelPicker } from "@/components/model-picker/chat-model-picker";
import type { ModelSelectionControls } from "@/lib/agent-chat/model-selection-store";
import styles from "./model-picker.module.css";

/**
 * A escolha do modelo nos campos do Hermes: o seletor (`components/model-picker`) por cima da tela. O campo não mostra o
 * modelo (canvas "Input do detalhe da entidade"): a folha abre quando se envia `/model` (`isModelCommand`). `useModelPicker`
 * guarda se ela foi pedida e o `HermesComposer` a monta, ou diz por que ainda não há o que abrir.
 */

/** O que o campo diz quando o `/model` chegou antes da lista. */
export const MODEL_WAITING_TEXTS = {
  loading: "Carregando os modelos...",
  failed: "Não foi possível carregar os modelos. Envie /model de novo.",
} as const;

/** A escolha de um campo: o que o servidor oferece, se a folha está aberta e como abri-la e fechá-la. */
export interface ModelPickerState {
  /** O que o servidor oferece e a escolha atual; `null` quando não há (ou ainda não há) o que escolher. */
  choice: { options: ModelOptionsDto; selection: ModelSelection } | null;
  open: boolean;
  /** A folha foi pedida e a lista não está aqui: a caminho, ou a leitura falhou. */
  waiting: "loading" | "failed" | null;
  /** Abre a folha (o `/model`), ou a deixa pedida até a lista chegar. Sem provedor ligado não faz nada. */
  show: () => void;
  close: () => void;
  panelId: string;
  controls: ModelSelectionControls;
  /** O texto do campo, que recebe o foco quando a folha fecha. */
  returnFocus: RefObject<HTMLElement | null>;
  /** O menu dos agentes; a edição de um item roda sem eles. */
  agents: boolean;
  /** Quem abriu a folha sai da frente quando ela leva a outra página (o painel do chat fecha). */
  onLeave?: (() => void) | undefined;
}

/**
 * A escolha de um campo. Lê as opções do servidor quando o campo aparece. Sem o modo modelo neste ambiente, `choice`
 * é `null`.
 */
export function useModelPicker(
  controls: ModelSelectionControls,
  { returnFocus, agents = true, onLeave }: { returnFocus: RefObject<HTMLElement | null>; agents?: boolean; onLeave?: (() => void) | undefined },
): ModelPickerState {
  const [asked, setAsked] = useState(false);
  const panelId = useId();
  const { options, selection, status, load } = controls;
  const choice = useMemo(() => (options && selection ? { options, selection } : null), [options, selection]);
  const open = asked && choice !== null;
  const waiting = !asked || choice ? null : status === "error" ? "failed" : "loading";
  const off = status === "off";

  useEffect(() => {
    void load();
  }, [load]);
  // Sem provedor não há folha: o pedido dela não fica guardado.
  useEffect(() => {
    if (off) setAsked(false);
  }, [off]);

  const close = useCallback(() => setAsked(false), []);
  const show = useCallback(() => {
    if (off) return;
    setAsked(true);
    if (!choice) void load();
  }, [off, choice, load]);

  return { choice, open, waiting, show, close, panelId, controls, returnFocus, agents, onLeave };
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
