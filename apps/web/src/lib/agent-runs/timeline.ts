import type { AgentRunUpdateDto, CacheTtlKind, TurnCacheSummaryDto } from "@repo/contracts";
import { type AgentRunUpdateData, type CompactionTrigger, compactionTriggerSchema, parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { usesComputerScreen } from "@repo/contracts/computer-screen";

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

/** Um passo do pedido (`step.started` / `step.finished`): o agente interno, o texto pronto e como acabou. */
export interface StepEntry {
  kind: "step";
  seq: number;
  stepId: string;
  agent: string;
  label: string;
  state: "running" | "done" | "failed";
  errorCode: string | null;
}

/** Para onde o roteador mandou o pedido (`routing.decision`): o destino, a certeza e quanto custou decidir. */
export interface RoutingEntry {
  kind: "routing";
  seq: number;
  destination: string;
  confidence: number | null;
  latencyMs: number | null;
  model: string | null;
}

/** A fala virou um comando (`voice.parsed`): o que foi entendido e o modelo que entendeu. */
export interface VoiceEntry {
  kind: "voice";
  seq: number;
  command: string;
  latencyMs: number | null;
  model: string | null;
}

/** Uma rodada do modelo (`usage`): tokens, cache, economia e expiracao da chamada. */
export interface RoundEntry {
  kind: "round";
  seq: number;
  at: string;
  round: number;
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  costUsd: number | null;
  cacheSavingsUsd: number | null;
  cacheReadSavingsUsd: number | null;
  cacheWritePremiumUsd: number | null;
  cacheTtlSeconds: number | null;
  cacheExpiresAt: string | null;
  cacheTtlKind: CacheTtlKind | null;
  /** E a primeira chamada depois de uma compactacao: o cache do prompt recomecou. */
  afterCompaction: boolean;
}

/** O contexto foi trocado por um resumo (`compaction`): de quantos tokens para quantos. */
export interface CompactionEntry {
  kind: "compaction";
  seq: number;
  tokensBefore: number;
  tokensAfter: number;
  trigger: CompactionTrigger;
}

/** Uma escrita num servico externo (`external.write`): uma linha por chamada, com o desfecho mais recente. */
export interface WriteEntry {
  kind: "write";
  seq: number;
  write: AgentRunUpdateData<"external.write">;
}

export type TimelineEntry = MessageEntry | ToolEntry | NoticeEntry | StepEntry | RoutingEntry | VoiceEntry | RoundEntry | CompactionEntry | WriteEntry;

/** Uma tarefa ou artefato que a execucao criou, alterou ou apagou (`entity.touched`). */
export interface TouchedEntity {
  kind: "task" | "artifact";
  id: string;
  name: string;
  artifactType: string | null;
  operation: "create" | "update" | "delete";
}

export interface RunSpend {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** O consumo do modelo (`usage`), somado entre as chamadas do turno. */
export interface RunUsage {
  provider: string | null;
  model: string | null;
  rounds: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  cachedTokens: number;
  costUsd: number | null;
  savingsUsd: number | null;
  readSavingsUsd: number | null;
  writePremiumUsd: number | null;
  ttlSeconds: number | null;
  expiresAt: string | null;
  ttlKind: CacheTtlKind | null;
}

/** Quem respondeu (`answered.by`). */
export interface AnsweredBy {
  provider: string | null;
  model: string | null;
  effort: string | null;
}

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
  /** O titulo que o agente deu a execucao (`title`); vazio ate ele chegar. */
  title: string;
  /** O que o agente faz agora (`progress`); vazio quando nao ha texto ou a execucao acabou. */
  progress: string;
  /** As tarefas e os artefatos que a execucao tocou, sem repetir: a ultima operacao de cada um vale. */
  touched: TouchedEntity[];
  usage: RunUsage | null;
  /** O gasto das chamadas que nao sao rodada do agente (o resumo de uma compactacao, o titulo): soma no total (`spentOf`), nunca no cache. */
  sideUsage: RunSpend;
  answeredBy: AnsweredBy | null;
  /** A execucao chamou uma ferramenta da tela do computador: a conversa oferece o atalho para ve-la. */
  usesScreen?: true;
  /** Uma ferramenta da tela espera a pessoa devolver o controle (`screen.wait`, #438). */
  waitingScreen?: true;
  /** O computador que a execucao pediu (`computer.state`), enquanto ha o que dizer: ligando, esperando vaga ou que nao ligou. */
  computer?: { state: "waking" | "waiting" | "start_failed"; awake?: number; max?: number };
};

export function emptyTimeline(): Timeline {
  return { cursor: 0, entries: [], pending: "", title: "", progress: "", touched: [], usage: null, sideUsage: { inputTokens: 0, outputTokens: 0, costUsd: 0 }, answeredBy: null };
}

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function touch(touched: readonly TouchedEntity[], data: Record<string, unknown>): TouchedEntity[] {
  const id = text(data.id);
  if (!id || (data.kind !== "task" && data.kind !== "artifact")) return [...touched];
  const operation = data.operation === "update" || data.operation === "delete" ? data.operation : "create";
  const next: TouchedEntity = { kind: data.kind, id, name: text(data.name) ?? id, artifactType: text(data.artifactType), operation };
  const known = touched.some((entity) => entity.kind === next.kind && entity.id === id);
  // Criar e depois alterar segue "criada": o que a pessoa quer saber e que a execucao fez o registro nascer.
  return known ? touched.map((entity) => (entity.kind === next.kind && entity.id === id ? { ...next, operation: entity.operation === "create" && operation === "update" ? "create" : operation } : entity)) : [...touched, next];
}

function stepEntry(state: Timeline, update: AgentRunUpdateDto, data: Record<string, unknown>, finished: boolean): TimelineEntry[] {
  const stepId = text(data.id) ?? `seq-${update.seq}`;
  const failed = finished && (data.status === "failed" || data.status === "cancelled" || data.status === "interrupted" || text(data.errorCode) !== null);
  const next: StepEntry = {
    kind: "step", seq: update.seq, stepId, agent: text(data.agent) ?? "", label: text(data.label) ?? stepId,
    state: finished ? (failed ? "failed" : "done") : "running", errorCode: text(data.errorCode),
  };
  const known = state.entries.some((entry) => entry.kind === "step" && entry.stepId === stepId);
  if (!known) return [...state.entries, next];
  // O fim do passo atualiza a linha que o inicio abriu (a ordem na lista e a do inicio).
  return state.entries.map((entry) => (entry.kind === "step" && entry.stepId === stepId ? { ...next, seq: entry.seq, label: text(data.label) ?? entry.label, agent: text(data.agent) ?? entry.agent } : entry));
}

const NOTICES: Record<string, NoticeKind> = {
  "job.lease_expired": "lease_expired",
  "run.retry": "retry",
  "run.resumed": "resumed",
};

function writeEntry(entries: readonly TimelineEntry[], seq: number, data: unknown): TimelineEntry[] {
  const parsed = parseAgentRunUpdateData("external.write", data);
  if (!parsed?.success) return [...entries];
  const write = parsed.data as AgentRunUpdateData<"external.write">;
  const same = (entry: TimelineEntry): entry is WriteEntry => entry.kind === "write" && entry.write.toolCallId === write.toolCallId;
  if (!entries.some(same)) return [...entries, { kind: "write", seq, write }];
  return entries.map((entry) => (same(entry) ? { ...entry, write: { ...entry.write, ...write } } : entry));
}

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
      return { ...base, ...(usesComputerScreen(entry.name, data.args) ? { usesScreen: true as const } : {}), entries: [...state.entries, entry] };
    }
    case "tool.finished": {
      const toolCallId = String(data.toolCallId);
      const outcome = data.isError === true ? "failed" : "done";
      const known = state.entries.some((entry) => entry.kind === "tool" && entry.toolCallId === toolCallId);
      if (!known) return { ...base, entries: [...state.entries, { kind: "tool", seq: update.seq, toolCallId, name: String(data.name), state: outcome }] };
      return { ...base, entries: state.entries.map((entry) => (entry.kind === "tool" && entry.toolCallId === toolCallId ? { ...entry, state: outcome } : entry)) };
    }
    case "screen.wait": {
      const { waitingScreen: _previous, ...rest } = base;
      return data.state === "waiting" ? { ...rest, waitingScreen: true } : rest;
    }
    case "computer.state": {
      const { computer: _previous, ...rest } = base;
      if (data.state !== "waking" && data.state !== "waiting" && data.state !== "start_failed") return rest;
      const awake = num(data.awake);
      const max = num(data.max);
      return { ...rest, computer: { state: data.state, ...(awake === null ? {} : { awake }), ...(max === null ? {} : { max }) } };
    }
    case "title":
      return { ...base, title: text(data.text) ?? state.title };
    case "progress":
      return { ...base, progress: text(data.text) ?? "" };
    case "step.started":
      return { ...base, entries: stepEntry(state, update, data, false) };
    case "step.finished":
      return { ...base, entries: stepEntry(state, update, data, true) };
    case "external.write":
      return { ...base, entries: writeEntry(state.entries, update.seq, update.data) };
    case "entity.touched":
      return { ...base, touched: touch(state.touched, data) };
    case "routing.decision": {
      const entry: RoutingEntry = { kind: "routing", seq: update.seq, destination: text(data.destination) ?? "agent", confidence: num(data.confidence), latencyMs: num(data.latencyMs), model: text(data.model) };
      return { ...base, entries: [...state.entries, entry] };
    }
    case "voice.parsed": {
      const command = typeof data.command === "string" ? data.command : data.command === undefined ? "" : JSON.stringify(data.command);
      const entry: VoiceEntry = { kind: "voice", seq: update.seq, command, latencyMs: num(data.latencyMs), model: text(data.model) };
      return { ...base, entries: [...state.entries, entry] };
    }
    case "usage": {
      if (text(data.purpose)) {
        const side = state.sideUsage;
        return {
          ...base,
          sideUsage: {
            inputTokens: side.inputTokens + (num(data.inputTokens) ?? 0),
            outputTokens: side.outputTokens + (num(data.outputTokens) ?? 0),
            costUsd: side.costUsd + (num(data.costUsd) ?? 0),
          },
        };
      }
      const input = num(data.inputTokens) ?? 0;
      const output = num(data.outputTokens) ?? 0;
      const cacheRead = num(data.cacheReadTokens) ?? 0;
      const cacheWrite = num(data.cacheWriteTokens) ?? 0;
      const cacheWrite1h = num(data.cacheWrite1hTokens) ?? 0;
      const cost = num(data.costUsd);
      const savings = num(data.cacheSavingsUsd);
      const readSavings = num(data.cacheReadSavingsUsd);
      const writePremium = num(data.cacheWritePremiumUsd);
      const ttlSeconds = num(data.cacheTtlSeconds);
      const expiresAt = text(data.cacheExpiresAt);
      const ttlKind =
        data.cacheTtlKind === "guaranteed" || data.cacheTtlKind === "estimated" || data.cacheTtlKind === "provider_managed"
          ? data.cacheTtlKind
          : null;
      const before = state.usage;
      const rounds = (before?.rounds ?? 0) + 1;
      const round = num(data.round) ?? rounds;
      const touchedCache = cacheRead > 0 || cacheWrite > 0 || ttlKind !== null;
      const usage: RunUsage = {
        provider: text(data.provider) ?? before?.provider ?? null,
        model: text(data.model) ?? before?.model ?? null,
        rounds,
        inputTokens: (before?.inputTokens ?? 0) + input,
        outputTokens: (before?.outputTokens ?? 0) + output,
        cacheReadTokens: (before?.cacheReadTokens ?? 0) + cacheRead,
        cacheWriteTokens: (before?.cacheWriteTokens ?? 0) + cacheWrite,
        cacheWrite1hTokens: (before?.cacheWrite1hTokens ?? 0) + cacheWrite1h,
        cachedTokens: cacheRead + cacheWrite,
        costUsd: cost === null ? (before?.costUsd ?? null) : (before?.costUsd ?? 0) + cost,
        savingsUsd: savings === null ? (before?.savingsUsd ?? null) : (before?.savingsUsd ?? 0) + savings,
        readSavingsUsd:
          readSavings === null ? (before?.readSavingsUsd ?? null) : (before?.readSavingsUsd ?? 0) + readSavings,
        writePremiumUsd:
          writePremium === null ? (before?.writePremiumUsd ?? null) : (before?.writePremiumUsd ?? 0) + writePremium,
        ttlSeconds: touchedCache ? ttlSeconds : (before?.ttlSeconds ?? null),
        expiresAt: touchedCache ? expiresAt : (before?.expiresAt ?? null),
        ttlKind: touchedCache ? ttlKind : (before?.ttlKind ?? null),
      };
      const entry: RoundEntry = {
        kind: "round",
        seq: update.seq,
        at: update.at,
        round,
        provider: text(data.provider),
        model: text(data.model),
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        cacheWrite1hTokens: cacheWrite1h,
        costUsd: cost,
        cacheSavingsUsd: savings,
        cacheReadSavingsUsd: readSavings,
        cacheWritePremiumUsd: writePremium,
        cacheTtlSeconds: ttlSeconds,
        cacheExpiresAt: expiresAt,
        cacheTtlKind: ttlKind,
        afterCompaction: data.afterCompaction === true,
      };
      return { ...base, entries: [...state.entries, entry], usage };
    }
    case "compaction": {
      const tokensBefore = num(data.tokensBefore);
      const tokensAfter = num(data.tokensAfter);
      if (tokensBefore === null || tokensAfter === null) return base;
      // Um gatilho que o contrato nao conhece (um log de outra versao) vale como o automatico.
      const trigger = compactionTriggerSchema.safeParse(data.trigger).data ?? "auto";
      return { ...base, entries: [...state.entries, { kind: "compaction", seq: update.seq, tokensBefore, tokensAfter, trigger }] };
    }
    case "answered.by":
      return { ...base, answeredBy: { provider: text(data.provider), model: text(data.model), effort: text(data.effort) } };
    case "run.finished": {
      // Cancelada enquanto ligava ou esperava, nao ha mais espera para mostrar; que nao ligou segue dito.
      const { computer, waitingScreen: _ended, ...rest } = base;
      return {
        ...rest,
        ...(computer?.state === "start_failed" ? { computer } : {}),
        pending: "",
        progress: "",
        finished: { status: String(data.status), error: typeof data.error === "string" ? data.error : null },
      };
    }
    default: {
      const notice = NOTICES[update.type];
      if (!notice) return base;
      // A retomada repete as chamadas: se a pessoa ainda estiver com a tela, a espera e dita de novo.
      const { waitingScreen: _previous, ...rest } = base;
      const kept = update.type === "run.resumed" ? rest : base;
      return { ...kept, entries: [...state.entries, { kind: "notice", seq: update.seq, notice }] };
    }
  }
}

/** Aplica as atualizacoes em ordem; as que o cursor ja passou (a pagina e o stream se sobrepoem) sao ignoradas. */
export function applyUpdates(state: Timeline, updates: readonly AgentRunUpdateDto[]): Timeline {
  return updates.reduce(applyOne, state);
}

/** Converte o `RunUsage` acumulado para `TurnCacheSummaryDto`, para reutilizar os formatadores de cache do chat. */
/** Tudo o que a execucao gastou, como nos totais do rastro que a API monta; `null` sem gasto nenhum. */
export function spentOf({ usage, sideUsage }: Pick<Timeline, "usage" | "sideUsage">): RunSpend | null {
  const total = {
    inputTokens: (usage?.inputTokens ?? 0) + sideUsage.inputTokens,
    outputTokens: (usage?.outputTokens ?? 0) + sideUsage.outputTokens,
    costUsd: (usage?.costUsd ?? 0) + sideUsage.costUsd,
  };
  return total.inputTokens + total.outputTokens > 0 ? total : null;
}

export function runUsageToCacheSummary(usage: RunUsage): TurnCacheSummaryDto {
  const uncachedInputTokens = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  const hitRate = usage.inputTokens > 0 ? usage.cacheReadTokens / usage.inputTokens : undefined;
  return {
    rounds: usage.rounds,
    inputTokens: usage.inputTokens,
    uncachedInputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    cacheWrite1hTokens: usage.cacheWrite1hTokens,
    cachedTokens: usage.cachedTokens,
    ...(hitRate !== undefined ? { hitRate } : {}),
    costUsd: usage.costUsd ?? 0,
    ...(usage.savingsUsd !== null ? { savingsUsd: usage.savingsUsd } : {}),
    ...(usage.readSavingsUsd !== null ? { readSavingsUsd: usage.readSavingsUsd } : {}),
    ...(usage.writePremiumUsd !== null ? { writePremiumUsd: usage.writePremiumUsd } : {}),
    ...(usage.ttlSeconds !== null ? { ttlSeconds: usage.ttlSeconds } : {}),
    ...(usage.expiresAt !== null ? { expiresAt: usage.expiresAt } : {}),
    ...(usage.ttlKind !== null ? { ttlKind: usage.ttlKind } : {}),
  };
}
