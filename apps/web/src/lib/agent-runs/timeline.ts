import type { AgentRunUpdateDto } from "@repo/contracts";

/** Uma fala da conversa: o pedido da pessoa ou a resposta do agente. */
export interface MessageEntry {
  kind: "message";
  seq: number;
  role: "user" | "assistant";
  text: string;
}

/** Uma ferramenta que o agente chamou: rodando, concluida ou com erro. */
export interface ToolEntry {
  kind: "tool";
  seq: number;
  toolCallId: string;
  name: string;
  state: "running" | "done" | "failed";
}

/** O que aconteceu com a execucao que nao e fala: o processo caiu, tentou de novo, retomou. */
export type NoticeKind = "lease_expired" | "retry" | "resumed";

export interface NoticeEntry {
  kind: "notice";
  seq: number;
  notice: NoticeKind;
}

export type TimelineEntry = MessageEntry | ToolEntry | NoticeEntry;

export interface RunOutcome {
  status: string;
  error: string | null;
}

export type Timeline = {
  /** O `seq` da ultima atualizacao aplicada: o cursor com que o stream reconecta. */
  cursor: number;
  entries: TimelineEntry[];
  /** O texto que o agente escreve agora, ainda sem a mensagem que o fecha: provisorio, some quando ela chega. */
  pending: string;
  /** Presente depois da atualizacao `run.finished`. */
  finished?: RunOutcome;
};

export function emptyTimeline(): Timeline {
  return { cursor: 0, entries: [], pending: "" };
}

const NOTICES: Record<string, NoticeKind> = {
  "job.lease_expired": "lease_expired",
  "run.retry": "retry",
  "run.resumed": "resumed",
};

function applyOne(state: Timeline, update: AgentRunUpdateDto): Timeline {
  if (update.seq <= state.cursor) return state;
  const base = { ...state, cursor: update.seq };
  const data = (update.data ?? {}) as Record<string, unknown>;

  switch (update.type) {
    case "message": {
      if (data.role !== "user" && data.role !== "assistant") return base;
      const entry: MessageEntry = { kind: "message", seq: update.seq, role: data.role, text: typeof data.text === "string" ? data.text : "" };
      // A mensagem do agente traz o texto inteiro do turno: o que veio aos poucos era so o rascunho dela.
      return { ...base, entries: [...state.entries, entry], pending: data.role === "assistant" ? "" : state.pending };
    }
    case "text":
      return { ...base, pending: state.pending + (typeof data.delta === "string" ? data.delta : "") };
    case "message.discarded":
      return { ...base, pending: "" };
    case "tool.started": {
      const entry: ToolEntry = { kind: "tool", seq: update.seq, toolCallId: String(data.toolCallId), name: String(data.name), state: "running" };
      return { ...base, entries: [...state.entries, entry] };
    }
    case "tool.finished": {
      const toolCallId = String(data.toolCallId);
      const outcome = data.isError === true ? "failed" : "done";
      const known = state.entries.some((entry) => entry.kind === "tool" && entry.toolCallId === toolCallId);
      if (!known) return { ...base, entries: [...state.entries, { kind: "tool", seq: update.seq, toolCallId, name: String(data.name), state: outcome }] };
      return { ...base, entries: state.entries.map((entry) => (entry.kind === "tool" && entry.toolCallId === toolCallId ? { ...entry, state: outcome } : entry)) };
    }
    case "run.finished":
      return { ...base, pending: "", finished: { status: String(data.status), error: typeof data.error === "string" ? data.error : null } };
    default: {
      const notice = NOTICES[update.type];
      return notice ? { ...base, entries: [...state.entries, { kind: "notice", seq: update.seq, notice }] } : base;
    }
  }
}

/** Aplica as atualizacoes em ordem; as que o cursor ja passou (a pagina e o stream se sobrepoem) sao ignoradas. */
export function applyUpdates(state: Timeline, updates: readonly AgentRunUpdateDto[]): Timeline {
  return updates.reduce(applyOne, state);
}
