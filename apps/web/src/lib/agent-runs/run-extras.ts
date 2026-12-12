import type { AgentRunDto } from "@repo/contracts";
import type { Timeline } from "./timeline";

/**
 * O que a API de execucoes vai acrescentar a `AgentRunDto` (planos #352/#354: `phase`, `conversation_id`, `meta`):
 * campos opcionais, lidos sem confiar que existam. Enquanto o backend nao os manda, o resto da tela funciona sem eles.
 * Nada daqui entra em `packages/contracts`: o contrato e do backend e o dele chega por outra slice.
 */
export interface AgentRunExtras {
  /** O refinamento do status (`awaiting_transcription`, `interrupted`, `routing`...). */
  phase?: string | null;
  /** A conversa a que o turno pertence. */
  conversationId?: string | null;
  /** Livre: o titulo calculado (`title`), a situacao de revisao (`situation`) e o que mais o tipo precisar. */
  meta?: Record<string, unknown> | null;
}

export type AgentRunWire = AgentRunDto & AgentRunExtras;

export function runPhase(run: AgentRunDto): string | null {
  const phase = (run as AgentRunWire).phase;
  return typeof phase === "string" && phase !== "" ? phase : null;
}

export function runMeta(run: AgentRunDto): Record<string, unknown> {
  const meta = (run as AgentRunWire).meta;
  return meta && typeof meta === "object" ? meta : {};
}

const TITLE_LIMIT = 90;

function firstLine(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? text;
  return line.trim();
}

/** O titulo curto de um pedido: o que o agente deu a execucao, senao a primeira linha do pedido, cortada. */
export function runTitle(run: Pick<AgentRunDto, "prompt">, extras: { title?: string | null; meta?: Record<string, unknown> } = {}): string {
  const given = extras.title || (typeof extras.meta?.title === "string" ? extras.meta.title : "");
  const base = given || firstLine(run.prompt) || "Execução";
  return base.length > TITLE_LIMIT ? `${base.slice(0, TITLE_LIMIT).trimEnd()}…` : base;
}

/** Como a execucao esta agora, em palavras: o que o agente anuncia, ou a espera de um servico de fora. */
export function liveText(phase: string | null, timeline: Pick<Timeline, "progress">): string | null {
  if (timeline.progress) return timeline.progress;
  if (phase === "awaiting_transcription") return "Esperando o transcritor";
  return null;
}

/** A resposta do agente: o texto da ultima mensagem dele na conversa (o do turno inteiro). */
export function answerOf(timeline: Pick<Timeline, "entries">): string {
  for (let index = timeline.entries.length - 1; index >= 0; index -= 1) {
    const entry = timeline.entries[index];
    if (entry.kind === "message" && entry.role === "assistant") return entry.text;
  }
  return "";
}

/** O pedido como o log o conta (a primeira fala da pessoa), senao o pedido guardado na execucao. */
export function askedOf(run: Pick<AgentRunDto, "prompt">, timeline: Pick<Timeline, "entries">): string {
  const first = timeline.entries.find((entry) => entry.kind === "message" && entry.role === "user");
  return first && first.kind === "message" ? first.text : run.prompt;
}

/** Duracao curta para o "durou": segundos ate um minuto, depois minutos. */
export function durationLabel(startedAt: string | null, finishedAt: string | null): string | null {
  if (!startedAt || !finishedAt) return null;
  const seconds = Math.max(0, Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}
