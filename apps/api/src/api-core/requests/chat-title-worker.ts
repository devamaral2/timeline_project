import { FastStageError } from "../agent/errors/agent.errors";
import { chatTitleOutput } from "./request-agent-schemas";
import type { RequestAgentRunner } from "./request-agent-runner";
import type { RequestStore } from "./request-store";

/** O job do titulo: a conversa, o turno que o disparou e o titulo provisorio que ele deve trocar. */
export interface ChatTitlePayload {
  requestId: string;
  turnId?: string;
  /** O nome da tarefa quando o job entrou na fila. So ele e trocado: um nome que a pessoa escolheu depois vale mais. */
  provisional: string;
}

const MAX_TITLE_CHARS = 60;
const MAX_ANSWER_CHARS = 600;

/** Uma linha, sem aspas nem ponto final, ate `MAX_TITLE_CHARS`. */
export function cleanChatTitle(raw: string): string {
  const line = raw.replace(/\s+/g, " ").replace(/^["'“”‘’«»\s]+|["'“”‘’«»\s.]+$/g, "");
  return line.length <= MAX_TITLE_CHARS ? line : `${line.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
}

/**
 * O titulo da conversa (tarefa `chat`): quando o primeiro turno termina, o agente le a primeira mensagem e a resposta
 * e da um nome curto e descritivo, trocando o provisorio (o comeco da mensagem). Vive aqui, e nao na rota do turno,
 * porque o Hermes e o modo modelo respondem texto livre: o titulo e igual nas tres rotas. Usa o modelo do servidor,
 * o dos agentes dos passos, e nunca o que o usuario escolheu para a conversa.
 *
 * Quem erra aqui nao afeta a conversa: o job so mexe no nome, e sem ele o provisorio fica.
 */
export class ChatTitleWorker {
  constructor(private readonly deps: { store: RequestStore; runner: RequestAgentRunner }) {}

  async run(payload: ChatTitlePayload, signal?: AbortSignal): Promise<void> {
    const { store, runner } = this.deps;
    const [first] = await store.turns(payload.requestId);
    // A conversa sumiu, ou a pessoa ja deu outro nome a ela.
    if (!first || first.record.title !== payload.provisional) return;

    const { prompt, answer } = first.record;
    const { value } = await runner.run({
      agent: "chat-title", now: first.record.turnAt ?? first.record.createdAt, schema: chatTitleOutput, signal,
      user: [
        "Primeira mensagem do usuário:", prompt, "",
        "Resposta do assistente:", answer ? answer.slice(0, MAX_ANSWER_CHARS) : "(sem resposta)",
      ].join("\n"),
    });
    const title = cleanChatTitle(value.title);
    if (!title) throw new FastStageError("invalid");
    await store.retitle(payload.requestId, payload.provisional, title);
  }
}
