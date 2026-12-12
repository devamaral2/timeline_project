import type { AgentRequestKind, ModelSelection, RequestRoute, TaskSituation } from "@repo/contracts";
import { modelSelectionSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import type { CompatAgent, CompatRun } from "./ports";

/**
 * Quais execucoes sao um pedido da API de pedidos e como cada uma aparece (`kind` e `route` do `RequestDto`). Uma execucao
 * fora desta tabela (`general-agent`, `deploy`) nao e um pedido: o modelo de leitura responde que nao a conhece. O
 * conteudo salvo (`save-content`) e a transcricao de video (`transcription`, S25) sao pedidos que so se lem e se
 * cancelam por id: nao entram na lista (`LISTED_STANDALONE_RUN_KINDS`).
 */
export interface RequestShape {
  kind: AgentRequestKind;
  route: RequestRoute;
}

const REQUEST_RUN_KINDS = {
  "chat-turn": "chat",
  "local-chat-turn": "chat",
  voice: "request",
  "entity-edit": "request",
  "food-generation": "request",
  "agent-file-edit": "request",
  "scheduled-run": "cron_run",
  "save-content": "save_content",
  transcription: "save_content_with_transcription",
} as const satisfies Record<string, AgentRequestKind>;

/** O que a lista de pedidos mostra alem das conversas: as execucoes avulsas. A execucao agendada fica fora dela (ADR 0036). */
export const LISTED_STANDALONE_RUN_KINDS = ["voice", "entity-edit", "food-generation", "agent-file-edit"] as const;

export function isRequestRunKind(kind: string): kind is keyof typeof REQUEST_RUN_KINDS {
  return Object.hasOwn(REQUEST_RUN_KINDS, kind);
}

/** `payload.route` do turno do chat: `steps` (a roteadora) ou `model` (a escolha do usuario); o padrao e o modo modelo. */
function chatRoute(payload: unknown): RequestRoute {
  const route = (payload as { route?: unknown } | null)?.route;
  return route === "steps" ? "steps" : "model";
}

export function shapeOf(run: Pick<CompatRun, "kind" | "payload">): RequestShape | undefined {
  if (!isRequestRunKind(run.kind)) return undefined;
  const kind: AgentRequestKind = REQUEST_RUN_KINDS[run.kind];
  switch (run.kind) {
    case "chat-turn":
      return { kind, route: chatRoute(run.payload) };
    case "local-chat-turn":
      return { kind, route: "local" };
    case "voice":
      return { kind, route: "voice" };
    case "food-generation":
      return { kind, route: "food" };
    case "entity-edit":
    case "agent-file-edit":
    case "scheduled-run":
    case "save-content":
    case "transcription":
      return { kind, route: "steps" };
  }
}

function field(payload: unknown, name: string): string | undefined {
  const value = (payload as Record<string, unknown> | null)?.[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** O que a pessoa escreveu ou falou; na execucao agendada, a instrucao da tarefa (esta mora no agente, nao na execucao). */
export function textOf(run: Pick<CompatRun, "kind" | "payload">, agent: CompatAgent | undefined): string | undefined {
  switch (run.kind) {
    case "chat-turn":
    case "entity-edit":
      return field(run.payload, "text");
    case "voice":
      return field(run.payload, "transcript");
    case "local-chat-turn":
      return field(run.payload, "message");
    case "food-generation":
      return field(run.payload, "name");
    case "agent-file-edit":
      return field(run.payload, "request");
    case "scheduled-run":
      return field(agent?.config, "instruction");
    case "transcription":
      return field(run.payload, "url");
    case "save-content":
      return field(run.payload, "title");
    default:
      return undefined;
  }
}

/** O provedor, o modelo e o esforco que a pessoa escolheu para a execucao (`payload.model`). */
export function modelOf(run: Pick<CompatRun, "payload">): ModelSelection | undefined {
  const parsed = modelSelectionSchema.safeParse((run.payload as { model?: unknown } | null)?.model);
  return parsed.success ? parsed.data : undefined;
}

/**
 * O que a conversa guarda em `agent_conversations.meta`, lido chave a chave (uma chave invalida some, as outras ficam):
 * `skipReview` e `bookmarked` sao as escolhas "Pular revisao" e "Guardada"; `situation` e a escolha ja aplicada a uma
 * conversa fechada (sem ela, vale a regra das flags); `model` e a escolha do primeiro turno; `sessionId` liga a conversa
 * ao primeiro pedido da sessao.
 */
export interface ConversationMeta {
  skipReview?: boolean;
  bookmarked?: boolean;
  situation?: TaskSituation;
  model?: ModelSelection;
  sessionId?: string;
  localSessionId?: string;
  title?: string;
}

const situationSchema = z.enum(["to_review", "reviewed", "bookmarked"]);

export function readMeta(meta: Record<string, unknown>): ConversationMeta {
  const out: ConversationMeta = {};
  if (typeof meta.skipReview === "boolean") out.skipReview = meta.skipReview;
  if (typeof meta.bookmarked === "boolean") out.bookmarked = meta.bookmarked;
  const situation = situationSchema.safeParse(meta.situation);
  if (situation.success) out.situation = situation.data;
  const model = modelSelectionSchema.safeParse(meta.model);
  if (model.success) out.model = model.data;
  for (const key of ["sessionId", "localSessionId", "title"] as const) {
    const value = meta[key];
    if (typeof value === "string" && value.length > 0) out[key] = value;
  }
  return out;
}
