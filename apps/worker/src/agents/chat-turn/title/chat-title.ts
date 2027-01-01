import { LeaseLostError, RunCancelledError, WorkerShutdownError } from "@repo/agents";
import { SENSITIVE_DATA_ERROR } from "@repo/sanitizer";
import { z } from "zod";
import { cleanForModel, refusalOf } from "../../sensitive-data/sensitive-data";
import { promptOf } from "../commands";
import type { TurnContext } from "../destination";
import { CHAT_TITLE_TIMEOUT_MS, CHAT_TITLE_TOOL, chatTitleSystem, chatTitleUser } from "../prompts/chat-title";
import { chatTitleOf } from "./provisional-title";

const MAX_TITLE_CHARS = 60;
const titleOutput = z.object({ title: z.string() });

/** Uma linha, sem aspas nem ponto final, ate `MAX_TITLE_CHARS`. */
export function cleanChatTitle(raw: string): string {
  const line = raw.replace(/\s+/g, " ").replace(/^["'“”‘’«»\s]+|["'“”‘’«»\s.]+$/g, "");
  return line.length <= MAX_TITLE_CHARS ? line : `${line.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
}

const textOf = (payload: unknown): string | undefined => {
  const text = (payload as { text?: unknown } | null | undefined)?.text;
  return typeof text === "string" && text.trim() !== "" ? text : undefined;
};

/**
 * O texto de outro turno so volta a um modelo se aquele turno passou pela roteadora sem recusa: o que terminou bem, ou falhou
 * por outro motivo. Um turno recusado por dado sensivel, ou ainda sem julgamento (na fila, rodando, cancelado), fica fora.
 */
const textWasAccepted = (run: { status: string; error?: string | null }) =>
  run.status === "succeeded" || run.status === "awaiting_user" || (run.status === "failed" && !run.error?.startsWith(`${SENSITIVE_DATA_ERROR}:`));

/** O que nao pode ser engolido: o turno perdeu o job ou foi cancelado. */
const endsTheTurn = (ctx: TurnContext, error: unknown) =>
  ctx.signal.aborted || error instanceof LeaseLostError || error instanceof WorkerShutdownError || error instanceof RunCancelledError;

/**
 * O titulo da conversa (ADR 0026), em duas etapas: a conversa nasce com o titulo por codigo da primeira mensagem
 * (`chatTitleOf`) ou sem titulo e, no primeiro turno em que o nome ainda e esse, o modelo do turno le a primeira
 * mensagem e da um nome curto e descritivo, que vai para a linha da conversa e para o log do turno (`title`). Um nome que
 * o usuario escolheu, ou que o modelo ja deu, nao se troca. Vale para qualquer destino, e roda junto com a roteadora.
 *
 * E melhoria de um nome que ja existe: quem erra aqui nao afeta o turno (sem modelo, sem chave, resposta
 * invalida, tempo esgotado: o titulo provisorio fica). So o cancelamento e a perda do job sobem.
 */
export async function ensureChatTitle(ctx: TurnContext): Promise<void> {
  const { conversationId } = ctx.run;
  const userId = ctx.run.userId;
  if (!conversationId || !ctx.model.choice) return;
  try {
    const conversation = await ctx.store.conversations.get(conversationId, userId);
    if (!conversation) return;
    const [first] = await ctx.store.runs.list(userId, { conversationId, kind: ctx.run.kind, order: "asc", limit: 1 });
    const firstText = textOf(first?.payload) ?? ctx.turn.text;
    if (conversation.title && conversation.title !== chatTitleOf(promptOf(firstText)) && conversation.title !== chatTitleOf(firstText)) return;
    // O primeiro turno pode ter sido recusado (pelo sanitizador, #446, ou pela roteadora): o nome sai entao do turno atual.
    const fromFirst = !first || first.id === ctx.run.id || textWasAccepted(first);
    // O nome aparece nas listas: o dado que a pessoa mandou enviar mesmo assim nao entra nele.
    const message = cleanForModel(promptOf(fromFirst && refusalOf(firstText) === undefined ? firstText : ctx.turn.text));

    const model = await ctx.model.resolve(undefined, { step: false });
    const { value } = await ctx.completeStructured({
      model,
      system: chatTitleSystem(ctx.run.createdAt),
      messages: [{ role: "user", content: chatTitleUser(message) }],
      schema: titleOutput,
      toolName: CHAT_TITLE_TOOL,
      timeoutMs: CHAT_TITLE_TIMEOUT_MS,
      purpose: "title",
    });
    const title = ctx.keys.mask.text(cleanChatTitle(value.title));
    if (!title) return;

    // O usuario pode ter dado outro nome enquanto o modelo pensava: um nome escolhido vale mais.
    const current = await ctx.store.conversations.get(conversationId, userId);
    if (!current || (current.title && current.title !== conversation.title)) return;
    await ctx.store.conversations.update(conversationId, { title }, userId);
    await ctx.updates.write("title", { text: title });
  } catch (error) {
    if (endsTheTurn(ctx, error)) throw error;
  }
}
