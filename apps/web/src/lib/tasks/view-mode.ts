import { useSyncExternalStore } from "react";
import { useReadOnly } from "@/lib/session/read-only-store";

/**
 * Modo de visualização dos artefatos (aba Notas). Três modos fixos: os seus artefatos, os dos agentes (skills e agentes
 * como arquivos) e todos. Na gaveta de filtros é a fileira "Quem" (Você, Agentes; sem escolha valem os dois). O modo em uso
 * filtra por executor (`actor`) e fica guardado no navegador. A agenda e a lista de tarefas não o usam: só têm tarefa de
 * pessoa (as conversas e as tarefas agendadas dos agentes moram em Execuções, #354). A barra inferior não muda de cor
 * com ele. Sem escolha guardada, ou com o armazenamento bloqueado, vale "Todos".
 */

export type ViewModeId = "human" | "agent" | "all";

export interface ViewMode {
  id: ViewModeId;
  label: string;
  /** Executor que vai à consulta; `undefined` deixa a API devolver os dois. */
  actor: "human" | "agent" | undefined;
}

export const VIEW_MODES: readonly ViewMode[] = [
  { id: "human", label: "Todos os seus artefatos", actor: "human" },
  { id: "agent", label: "Todos os artefatos de agentes", actor: "agent" },
  { id: "all", label: "Todos os artefatos", actor: undefined },
];

export const DEFAULT_VIEW_MODE_ID: ViewModeId = "all";
export const VIEW_MODE_STORAGE_KEY = "braid-view-mode";
/** Aviso da mesma aba: o navegador não avisa a própria aba quando o armazenamento muda. */
const VIEW_MODE_CHANGE_EVENT = "braid-view-mode-change";

/** O modo com este id; qualquer outro valor (inclusive `null`) cai no padrão. */
export function viewModeOf(id: string | null | undefined): ViewMode {
  return VIEW_MODES.find((mode) => mode.id === id) ?? VIEW_MODES[VIEW_MODES.length - 1];
}

/** A escolha guardada, ou o padrão. Armazenamento bloqueado também vale o padrão. */
export function readViewMode(): ViewModeId {
  try {
    return viewModeOf(window.localStorage.getItem(VIEW_MODE_STORAGE_KEY)).id;
  } catch {
    return DEFAULT_VIEW_MODE_ID;
  }
}

/** Guarda a escolha e avisa as telas abertas nesta aba. Sem armazenamento, o modo não sobrevive à recarga. */
export function writeViewMode(id: ViewModeId): void {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, id);
  } catch {}
  window.dispatchEvent(new Event(VIEW_MODE_CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(VIEW_MODE_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(VIEW_MODE_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * O modo em uso. As duas listas e a barra inferior o usam; a troca (na mesma
 * aba ou em outra) chega a todas. Antes da montagem, e no servidor, vale o padrão.
 */
export function useViewMode(): ViewMode {
  const id = useSyncExternalStore(subscribe, readViewMode, () => DEFAULT_VIEW_MODE_ID);
  // O visitante do link da agenda fica no padrão, qualquer que seja a escolha guardada no navegador: a API já só lhe
  // entrega o que é da pessoa, e um modo escolhido acenderia o filtro sem ele ter filtrado nada.
  const readOnly = useReadOnly();
  return viewModeOf(readOnly ? DEFAULT_VIEW_MODE_ID : id);
}
