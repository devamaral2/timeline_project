import type { AgentRunDto, LocalResponderDto, ThreadKind } from "@repo/contracts";
import { localName } from "@/lib/tasks/local-chat";

/**
 * A conversa de leitura da thread (spec 364, D2): as threads que nao sao chat abrem uma tela com a Conversa de cada
 * execucao em sequencia, sem campo de resposta. A thread de chat vai ao chat. Aqui ficam as regras puras: o endereco e a
 * ancora, o tipo que a linha de status diz, a janela de paginacao e o numero de cada bloco.
 */

/** Quantas execucoes entram por pagina da leitura: a conversa de cada uma e uma leitura do log, entao nao vem tudo de uma vez. */
export const CONVERSATION_PAGE_SIZE = 10;

const ANCHOR_PREFIX = "exec-";

/** O id do elemento (e da ancora `#exec-<runId>`) do bloco de uma execucao. */
export const runAnchorId = (runId: string): string => `${ANCHOR_PREFIX}${runId}`;

/** A execucao que a ancora (`location.hash`) pede, ou `null` quando nao e uma ancora de execucao. */
export function anchorRunIdOf(hash: string): string | null {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!fragment.startsWith(ANCHOR_PREFIX) || fragment.length === ANCHOR_PREFIX.length) return null;
  try {
    return decodeURIComponent(fragment.slice(ANCHOR_PREFIX.length));
  } catch {
    return fragment.slice(ANCHOR_PREFIX.length);
  }
}

const REPLY_PARAM = "responder";

/**
 * O caminho da conversa da thread, rolada ate a execucao pedida quando ha uma. `reply` e o "Responder": na thread de chat,
 * o chat abre no turno da execucao com o foco no campo de mensagem (`?responder=1`); nas outras, a leitura nao tem campo.
 */
export function threadConversationHref(userId: string, threadId: string, runId?: string, options: { reply?: boolean } = {}): string {
  const base = `/${userId}/execucoes/threads/${encodeURIComponent(threadId)}/conversa${options.reply ? `?${REPLY_PARAM}=1` : ""}`;
  return runId ? `${base}#${runAnchorId(runId)}` : base;
}

/** Se o endereco (`location.search`) pede o "Responder": o foco no campo de mensagem do chat. */
export const replyOf = (search: string): boolean => new URLSearchParams(search).get(REPLY_PARAM) === "1";

/** So a thread de chat tem o chat por conversa; as outras abrem a leitura. */
export const opensReading = (kind: ThreadKind): boolean => kind !== "chat";

/**
 * O tipo que a linha de status diz. O deploy nao e um tipo de thread (e uma execucao dentro do pedido solto): quando a
 * thread `run` e de deploy, ela se chama Deploy.
 */
export function threadKindLabel(kind: ThreadKind, runs: ReadonlyArray<Pick<AgentRunDto, "kind">>, local?: LocalResponderDto): string {
  if (kind === "routine") return "Rotina";
  if (kind === "local") return localName(local);
  if (kind === "chat") return "Chat";
  return runs.some((run) => run.kind === "deploy") ? "Deploy" : "Pedido solto";
}

/**
 * Onde a janela de execucoes comeca (o indice da primeira mostrada): as mais novas primeiro, mais uma pagina a cada
 * "Mostrar anteriores", e sempre ate a execucao que a ancora pediu, que nao pode ficar de fora.
 */
export function conversationStart({ total, pages, anchorIndex }: { total: number; pages: number; anchorIndex: number | null }): number {
  const byPages = Math.max(0, total - pages * CONVERSATION_PAGE_SIZE);
  return anchorIndex === null ? byPages : Math.min(byPages, Math.max(0, anchorIndex));
}

/**
 * O `#n` do bloco. A API devolve so as 200 execucoes mais recentes da thread, entao o primeiro bloco nao e o `#1` de uma
 * thread mais longa: o numero sai da contagem da thread, nao da posicao na lista.
 */
export const blockNumber = ({ runCount, loaded, index }: { runCount: number; loaded: number; index: number }): number =>
  Math.max(0, runCount - loaded) + index + 1;
