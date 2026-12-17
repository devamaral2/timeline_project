/**
 * Os tipos de execucao (`agent_runs.kind`) que a web sabe nomear. Um tipo que nao esta aqui (o backend ganha tipos
 * antes da web) aparece com o proprio nome, sem quebrar a tela. `reviewable: false` e o registro automatico: nao tem
 * situacao (as opções do detalhe da execução: Para revisar, Reservadas, Revisadas).
 */
export type RunKindIcon = "chat" | "agent" | "deploy" | "scheduled" | "audio" | "bookmark" | "desktop" | "edit" | "food" | "file";

export interface RunKindMeta {
  label: string;
  icon: RunKindIcon;
  reviewable: boolean;
}

const KINDS: Record<string, RunKindMeta> = {
  "chat-turn": { label: "Conversa", icon: "chat", reviewable: true },
  "general-agent": { label: "Agente", icon: "agent", reviewable: true },
  deploy: { label: "Deploy", icon: "deploy", reviewable: true },
  "scheduled-run": { label: "Agendada", icon: "scheduled", reviewable: true },
  transcription: { label: "Transcrição", icon: "audio", reviewable: true },
  "transcription-format": { label: "Formatação", icon: "audio", reviewable: true },
  "save-content": { label: "Conteúdo", icon: "bookmark", reviewable: false },
  "local-chat-turn": { label: "Chat local", icon: "desktop", reviewable: false },
  voice: { label: "Voz", icon: "audio", reviewable: true },
  "entity-edit": { label: "Edição", icon: "edit", reviewable: true },
  "agent-file-edit": { label: "Arquivo do agente", icon: "file", reviewable: true },
  "food-generation": { label: "Alimento", icon: "food", reviewable: true },
  "toolkit-guide": { label: "Guia de conexão", icon: "file", reviewable: false },
};

const UNKNOWN: RunKindMeta = { label: "", icon: "agent", reviewable: true };

export function runKindMeta(kind: string): RunKindMeta {
  return KINDS[kind] ?? { ...UNKNOWN, label: kind };
}

/** Os tipos conhecidos, na ordem da ficha de filtro. */
export const KNOWN_RUN_KINDS: readonly string[] = Object.keys(KINDS);

/** Os tipos que sao a conversa com o assistente: o chat continua um deles. */
export function isConversationKind(kind: string): boolean {
  return kind === "chat-turn" || kind === "general-agent";
}
