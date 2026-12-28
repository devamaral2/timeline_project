import type { LocalChatReport, LocalChatTurnReport, MachineOrder } from "@repo/contracts";
import { answer, type Answer } from "./chat";
import { ChatStore, type StoredTurn } from "./chat-store";
import { sleep } from "./files";
import { type Gateway, GatewayError } from "./gateway";
import { type LlamaServer, ModelError } from "./llama-server";

type TurnOrder = Extract<MachineOrder, { kind: "turn" }>;

/** O contrato corta a resposta aqui (`LOCAL_CHAT_LIMITS.answerChars`). */
const ANSWER_CHARS = 60_000;

const FAILURES: Record<ModelError["reason"], (detail: string) => string> = {
  memory: () => "O computador ficou sem memória para carregar este modelo.",
  unsupported: () => "Este modelo não funciona na versão do llama.cpp que roda neste computador. Escolha outro modelo.",
  context: (detail) => `A mensagem não cabe no contexto do modelo${detail ? ` (${detail} tokens)` : ""}. Encurte-a ou comece outra conversa.`,
  process: (detail) => `O modelo parou ou não terminou de abrir neste computador${detail ? ` (${detail})` : ""}.`,
  request: (detail) => `O modelo recusou o pedido${detail ? ` (${detail})` : ""}.`,
};

export function readableFailure(error: unknown): string {
  return error instanceof ModelError ? FAILURES[error.reason](error.detail) : "O modelo não conseguiu responder neste computador.";
}

export interface TurnRunnerOptions {
  gateway: Pick<Gateway, "reportTurn">;
  machineId: string;
  server: Pick<LlamaServer, "use">;
  chats: ChatStore;
  /** O modelo baixado com este id; `null` quando ele nao esta inteiro no computador. */
  model: (id: string) => { name: string; file: string } | null;
  progressMs?: number;
  /** Sem novidade, o servidor ainda precisa saber que o turno vive: ele fecha o que fica 5 minutos calado. */
  heartbeatMs?: number;
  retryMs?: number;
}

/** Os turnos que a pessoa pediu do web: um de cada vez, na ordem em que chegaram, contados ao servidor enquanto o modelo escreve. */
export class TurnRunner {
  private readonly open = new Map<string, AbortController>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly options: TurnRunnerOptions) {}

  /** Conta o fim dos turnos que uma parada do programa deixou sem fim. */
  async recover(): Promise<void> {
    for (const { sessionId, turn } of await this.options.chats.untold()) {
      const closed: StoredTurn = turn.status === "open" ? { ...turn, status: "interrupted" } : turn;
      await this.options.chats.save(sessionId, closed);
      void this.finish(sessionId, closed, {});
    }
  }

  /** Aceito pelo servidor: o turno entra na fila. O mesmo turno nunca roda duas vezes. */
  start(order: TurnOrder): Promise<void> {
    if (this.open.has(order.turnId)) return this.queue;
    const abort = new AbortController();
    this.open.set(order.turnId, abort);
    this.queue = this.queue.then(() => this.run(order, abort.signal)).finally(() => this.open.delete(order.turnId));
    return this.queue;
  }

  stop(turnId: string): void {
    this.open.get(turnId)?.abort();
  }

  private async run(order: TurnOrder, signal: AbortSignal): Promise<void> {
    const { options } = this;
    const { chats } = options;
    const model = options.model(order.modelId);
    const turn: StoredTurn = { id: order.turnId, text: order.message, answer: "", model: model?.name ?? order.modelId, status: "open", startedAt: new Date().toISOString(), told: false };
    if (!ChatStore.validId(order.sessionId)) return this.finish(order.sessionId, { ...turn, status: "failed" }, { text: "Esta conversa não tem um identificador que este computador aceite." });

    const before = await chats.turns(order.sessionId);
    if (before?.some((entry) => entry.id === order.turnId)) return;
    if (signal.aborted) return this.close(order.sessionId, { ...turn, status: "cancelled" });
    if (!model) return this.close(order.sessionId, { ...turn, status: "failed" }, { text: `O modelo ${turn.model} não está inteiro neste computador. Baixe-o de novo e tente outra vez.` });
    if (order.resume && !before) return this.close(order.sessionId, { ...turn, status: "failed" }, { text: "O histórico desta conversa não está neste computador." });
    await chats.save(order.sessionId, turn);

    // Um turno que falhou, ou que parou sem dizer nada, nao entra no que o modelo lembra.
    const history = (before ?? []).filter((entry) => entry.answer.trim() && entry.status !== "failed" && entry.status !== "open").map((entry) => ({ user: entry.text, assistant: entry.answer }));
    const stopTelling = this.tellProgress(order.sessionId, turn);
    try {
      const said = await options.server.use(model.file, signal, (running) => {
        turn.answer = "";
        this.opened.add(turn.id);
        return answer(running, history, order.message, signal, (text) => {
          turn.answer = text;
        });
      });
      stopTelling();
      await this.close(order.sessionId, { ...turn, answer: said.text, status: "completed" }, said);
    } catch (error) {
      stopTelling();
      if (signal.aborted) await this.close(order.sessionId, { ...turn, status: "cancelled" });
      else await this.close(order.sessionId, { ...turn, status: "failed" }, { text: readableFailure(error) });
    } finally {
      this.opened.delete(turn.id);
    }
  }

  /** Os turnos cujo modelo ja abriu: antes disso eles estao em preparo. */
  private readonly opened = new Set<string>();

  private async close(sessionId: string, turn: StoredTurn, said: Partial<Answer> = {}): Promise<void> {
    await this.options.chats.save(sessionId, turn);
    // Sem esperar: uma rede ruim nao segura o proximo turno.
    void this.finish(sessionId, turn, said);
  }

  private tellProgress(sessionId: string, turn: StoredTurn): () => void {
    const { progressMs = 1000, heartbeatMs = 30_000 } = this.options;
    let last = "";
    let lastAt = 0;
    let telling = false;
    const tell = async () => {
      const status = this.opened.has(turn.id) ? "running" : "preparing";
      const now = `${status} ${turn.answer.length}`;
      if (telling || (now === last && Date.now() - lastAt < heartbeatMs)) return;
      telling = true;
      last = now;
      lastAt = Date.now();
      await this.options.gateway.reportTurn(sessionId, this.body(turn, { status, ...(turn.answer ? { answer: turn.answer.slice(0, ANSWER_CHARS) } : {}) })).catch(() => {
        last = "";
      });
      telling = false;
    };
    void tell();
    const timer = setInterval(() => void tell(), progressMs);
    return () => clearInterval(timer);
  }

  /** O fim do turno chega ao servidor ainda que a rede demore; so o que ele recusa de vez se esquece. */
  private async finish(sessionId: string, turn: StoredTurn, said: Partial<Answer>): Promise<void> {
    const status = turn.status === "open" ? "interrupted" : turn.status;
    const text = (said.text ?? turn.answer).slice(0, ANSWER_CHARS);
    const usage = { ...(said.inputTokens === undefined ? {} : { inputTokens: said.inputTokens }), ...(said.outputTokens === undefined ? {} : { outputTokens: said.outputTokens }) };
    const body = this.body(turn, { status, answer: text, finishedAt: new Date().toISOString(), ...(Object.keys(usage).length > 0 ? { usage } : {}) });
    const base = this.options.retryMs ?? 5000;
    for (let wait = base; ; wait = Math.min(wait * 2, 60_000)) {
      try {
        await this.options.gateway.reportTurn(sessionId, body);
        break;
      } catch (error) {
        if (error instanceof GatewayError && [400, 404, 413].includes(error.status)) break;
        await sleep(wait);
      }
    }
    if (ChatStore.validId(sessionId)) await this.options.chats.save(sessionId, { ...turn, told: true });
  }

  private body(turn: StoredTurn, state: Pick<LocalChatTurnReport, "status" | "answer" | "finishedAt" | "usage">): LocalChatReport {
    return { program: "local-model", machineId: this.options.machineId, turns: [{ id: turn.id, message: turn.text, model: turn.model, startedAt: turn.startedAt, ...state }] };
  }
}
