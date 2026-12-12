import type { AgentRunDto, AgentRunMeta } from "@repo/contracts";
import type { Timeline } from "./timeline";

/** O refinamento do status (`awaiting_transcription`, `interrupted`, `routing`...); `null` quando a execucao nao tem. */
export function runPhase(run: AgentRunDto): string | null {
  return typeof run.phase === "string" && run.phase !== "" ? run.phase : null;
}

/** Os metadados tipados da execucao (`title`, `situation`, `url`...); vazios quando a API nao os manda. */
export function runMeta(run: AgentRunDto): AgentRunMeta {
  return run.meta && typeof run.meta === "object" ? run.meta : {};
}

const TITLE_LIMIT = 90;

function firstLine(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? text;
  return line.trim();
}

/**
 * O titulo curto de uma execucao: o que o agente deu a ela, senao o `meta.title` que o servidor guardou (a execucao sem
 * pedido, como o deploy, so tem esse), senao a primeira linha do pedido, cortada.
 */
export function runTitle(run: Pick<AgentRunDto, "prompt"> & { meta?: AgentRunMeta }, extras: { title?: string | null; meta?: AgentRunMeta } = {}): string {
  const meta = extras.meta ?? run.meta;
  const given = extras.title || (typeof meta?.title === "string" ? meta.title : "");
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
