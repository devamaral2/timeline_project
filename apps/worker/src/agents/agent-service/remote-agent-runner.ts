import {
  type AgentMessage,
  type AssistantMessage,
  abortReason,
  createRunLogWriter,
  finalAnswerMessage,
  hasSpentTokens,
  isAlreadyTheLastAnswer,
  LeaseLostError,
  type ModelChoice,
  RunCancelledError,
  RunFailedError,
  type RunAgentResult,
  summarizeTranscript,
  type Usage,
  WorkerShutdownError,
} from "@repo/agents";
import type { AgentsStore, JobFence } from "@repo/agents/store";
import {
  encodeMessage,
  parseServiceMessage,
  type ServiceMessage,
  SERVICE_RUNS_PATH,
  type StartMessage,
  type WorkerMessage,
} from "@repo/agents/service-protocol";
import { FALLBACK_ROLE } from "@repo/contracts/agent-runs";
import { WebSocket } from "ws";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import { type RunTokenRole, signRunToken } from "@repo/runtime/run-token";

/** Onde esta o servico do agente e como o worker se apresenta a ele. */
export interface AgentServiceConfig {
  /** O endereco do servico (`AGENT_SERVICE_URL`): `http://host:porta` ou `ws://host:porta`. */
  url: string;
  /** O Bearer (`AGENT_SERVICE_TOKEN`). */
  token: string;
  /**
   * O segredo dos tokens por execucao (`AGENT_RUN_TOKEN_SECRET`). Com ele o `start` leva o `mcpToken` e a capability `app`: as
   * ferramentas de dominio do app, pelo MCP, agindo como o usuario da execucao (ADR 0053). Sem ele o servico so tem as sem dominio.
   */
  runTokenSecret?: string;
  /** A validade dos tokens por execucao, em ms (`AGENT_RUN_TOKEN_TTL_MS`); sem valor, `RUN_TOKEN_TTL_MS` (6 h). */
  runTokenTtlMs?: number;
  /** A classe do WebSocket; nos testes, uma que derruba a conexao em pontos escolhidos. */
  WebSocketImpl?: typeof WebSocket;
  /** De quanto em quanto tempo o worker confere que o servico responde; sem resposta, a conexao cai. Padrao: 15 s. */
  keepaliveMs?: number;
}

/** O que a execucao remota recebe: a mesma montagem do `runAgent`, menos o que mora no servico (modelo, capabilities). */
export interface RemoteAgentSetup {
  userId: string;
  projectId?: string | null;
  /** O modelo e o esforco; o servico o resolve com as chaves dele. */
  model: ModelChoice;
  prompt: string;
  instructions?: string;
  /**
   * As capabilities que o servico ativa, por nome, para quem ainda nao manda papel (a `app` entra sozinha quando o worker tem o
   * segredo dos tokens). Com `role` o servico decide e este campo nao vai no `start`.
   */
  capabilities?: readonly string[];
  /**
   * O papel do agente geral (ADR 0051), escolhido pelo JEV: e o que o `start` leva (so o nome) e o que o token da execucao leva
   * ao MCP. Sem papel, o `start` leva as capabilities e o token vale `researcher`, na duvida.
   */
  role?: RunTokenRole;
  /** Com `role`: `false` quando nao ha conversa que receba a pergunta do `ask_user` (o papel fica sem a capability). */
  askUser?: boolean;
  maxTurns?: number;
  sessionId?: string;
  /** Como em `runAgent`: um texto devolvido vira a ultima fala do agente. */
  finalAnswer?: () => Promise<string | undefined> | string | undefined;
  /** A pergunta do `ask_user`, assim que o servico a manda (antes do resultado da ferramenta). */
  onAwaitingUser?: (question: string, toolCallId: string) => Promise<void> | void;
  /**
   * Chamado logo apos gravar cada resposta do assistente com gasto de tokens (rodada 1-based). `afterCompaction`: e a primeira
   * chamada depois de uma compactacao, que le o prompt sem o cache.
   */
  onAssistantMessage?: (message: AssistantMessage, round: number, info?: { afterCompaction: boolean }) => Promise<void> | void;
  /** O gasto da chamada que fez o resumo de uma compactacao: conta em `usage` com `purpose: "compaction"`. */
  onCompactionUsage?: (usage: Usage) => Promise<void> | void;
  deltaFlushChars?: number;
  log?: (message: string, error?: unknown) => void;
}

/** A capability do servico que traz as ferramentas do app pelo MCP. */
export const APP_CAPABILITY = "app";

export interface RemoteAgentRunOptions extends RemoteAgentSetup {
  store: AgentsStore;
  runId: string;
  fence?: JobFence;
  signal?: AbortSignal;
}

const DEFAULT_KEEPALIVE_MS = 15_000;
const DEFAULT_MAX_TURNS = 40;
/** O `start` leva a transcricao inteira. */
const MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

function socketUrl(base: string): string {
  const url = new URL(base);
  url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${SERVICE_RUNS_PATH}`;
  return url.toString();
}

/** Por que o worker pede o fim: o servico o ve em `cancel` e no erro que o laco lanca. */
function cancelReason(signal: AbortSignal): string {
  if (signal.reason instanceof LeaseLostError) return "lease_lost";
  if (signal.reason instanceof WorkerShutdownError) return "worker_shutdown";
  return "cancelled";
}

/**
 * A metade de persistencia de uma execucao de agente cujo laco roda no servico (ADR 0050). Faz o que `runAgent` faz sem o
 * laco: le a transcricao gravada, abre o WebSocket, manda o `start`, grava no `agents.db` cada mensagem e atualizacao que
 * voltam (com a posse do job conferida, pelo mesmo escritor do `runAgent`) e responde `persisted` depois de cada mensagem,
 * que e o que libera as ferramentas do servico. O worker segue dono da posse do job, do cancelamento e da retomada:
 *
 * - perdeu a posse ou o signal abortou: manda `cancel`, fecha o socket e sobe a razao (`LeaseLostError`, cancelamento);
 * - o socket fechou sem `end`: a conexao caiu como um worker cairia; `RunFailedError` com nova tentativa, que retoma da
 *   transcricao gravada.
 */
export async function runRemoteAgent(config: AgentServiceConfig, options: RemoteAgentRunOptions): Promise<RunAgentResult> {
  const { store, runId, fence, signal } = options;
  if (signal?.aborted) throw abortReason(signal);

  const writer = createRunLogWriter({ store, runId, fence, deltaFlushChars: options.deltaFlushChars });
  // O que as ferramentas do app tocaram (P2) vai pela porta do `domain-capability`: uma entidade por (tipo, id, operacao), conferida
  // contra o contrato, inclusive quando a retomada repete a chamada.
  const touched = storeRunUpdates({ store, runId, fence });
  const transcript = (await store.log.transcript(runId)) as AgentMessage[];
  const resumed = transcript.length > 0;
  let spentRounds = transcript.filter(
    (message): message is AssistantMessage => message.role === "assistant" && hasSpentTokens(message as AssistantMessage),
  ).length;

  const lastCompaction = await store.log.lastCompaction(runId);
  /** A proxima chamada ao modelo e a primeira depois de uma compactacao. */
  let afterCompaction = lastCompaction !== undefined && lastCompaction.seq === transcript.length;

  // O cancelamento pode ter chegado enquanto a transcricao era lida: sem esta conferencia, o servico rodaria o laco para nada.
  if (signal?.aborted) throw abortReason(signal);

  const WebSocketImpl = config.WebSocketImpl ?? WebSocket;
  const socket = new WebSocketImpl(socketUrl(config.url), {
    headers: { authorization: `Bearer ${config.token}` },
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  return new Promise<RunAgentResult>((resolve, reject) => {
    let settled = false;
    let queue: Promise<void> = Promise.resolve();
    let connectError: string | undefined;
    let alive = true;

    const send = (message: WorkerMessage) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(encodeMessage(message));
    };

    const keepalive = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    }, config.keepaliveMs ?? DEFAULT_KEEPALIVE_MS);
    keepalive.unref();

    const cleanup = () => {
      clearInterval(keepalive);
      signal?.removeEventListener("abort", onAbort);
    };

    /** Encerra a execucao uma vez so; `cancel` avisa o servico de que ninguem mais quer o que o laco produz. */
    const settle = (outcome: () => void, cancel?: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (cancel !== undefined) send({ type: "cancel", reason: cancel });
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close(1000);
      outcome();
    };
    const fail = (error: unknown) => settle(() => reject(error), "error");
    const succeed = (result: RunAgentResult) => settle(() => resolve(result));

    function onAbort() {
      if (signal) settle(() => reject(abortReason(signal)), cancelReason(signal));
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    const finish = async (end: Extract<ServiceMessage, { type: "end" }>) => {
      await writer.flush();
      switch (end.reason) {
        case "cancelled":
          return settle(() => reject(signal?.aborted ? abortReason(signal) : new RunCancelledError()));
        case "error":
          return settle(() => reject(new RunFailedError(end.message ?? "The agent service failed", end.retryable ?? true)));
        case "turn_limit":
          return settle(() =>
            // Com papel, o limite e o dele e so o servico o sabe: ele o diz no `end`.
            reject(new RunFailedError(end.message ?? `The run reached the limit of ${options.maxTurns ?? DEFAULT_MAX_TURNS} turns`, false)),
          );
        case "done": {
          const last = [...transcript].reverse().find((message) => message.role === "assistant") as AssistantMessage | undefined;
          const answer = await options.finalAnswer?.();
          if (answer !== undefined && last && !isAlreadyTheLastAnswer(last, answer)) {
            // A fala final: uma mensagem do assistente sem custo proprio, gravada no log e somada a transcricao.
            const message = finalAnswerMessage(answer, last) as unknown as AgentMessage;
            await writer.message(message);
            await writer.flush();
            transcript.push(message);
          }
          return succeed(summarizeTranscript(transcript, resumed));
        }
      }
    };

    const handle = async (raw: string) => {
      const message = parseServiceMessage(raw);
      if (!message) throw new RunFailedError("The agent service sent a message outside the protocol", false);
      switch (message.type) {
        case "message": {
          if (message.seq !== transcript.length) {
            throw new RunFailedError(`The agent service sent message ${message.seq} where ${transcript.length} was expected`, false);
          }
          const stored = message.message as unknown as AgentMessage;
          await writer.message(stored);
          transcript.push(stored);
          if (stored.role === "assistant" && hasSpentTokens(stored as AssistantMessage)) {
            spentRounds += 1;
            const first = afterCompaction;
            afterCompaction = false;
            await options.onAssistantMessage?.(stored as AssistantMessage, spentRounds, { afterCompaction: first });
          }
          send({ type: "persisted", seq: message.seq });
          return;
        }
        case "update": {
          const { update } = message;
          if (update.type === "entity.touched") {
            // O nome sai do `app.db` na leitura (como no `domain-capability`): so o que o contrato do log guarda.
            const { type: _type, name: _name, ...entity } = update;
            await writer.flush();
            await touched.recordTouched({ runId, toolCallId: "", entities: [entity] });
            return;
          }
          await writer.update(update);
          return;
        }
        case "awaiting_user":
          await options.onAwaitingUser?.(message.question, message.toolCallId);
          return;
        case "usage": {
          // O gasto de um turno ja esta na mensagem do assistente, que e o que grava `usage`; so o do resumo da compactacao
          // nao esta em mensagem nenhuma.
          if (message.purpose !== "compaction") return;
          const { usage } = message;
          await options.onCompactionUsage?.({
            input: usage.input,
            output: usage.output,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
            totalTokens: usage.totalTokens ?? usage.input + usage.output + usage.cacheRead + usage.cacheWrite,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: usage.cost ?? 0 },
          });
          return;
        }
        case "compaction": {
          // Entre a mensagem `seq - 1` e a `seq`: fora disso o servico e o worker contam mensagens diferentes.
          if (message.seq !== transcript.length) {
            throw new RunFailedError(`The agent service sent a compaction at ${message.seq} where ${transcript.length} was expected`, false);
          }
          const { type: _type, ...entry } = message;
          await writer.compaction(entry);
          afterCompaction = true;
          send({ type: "persisted", seq: message.seq, target: "compaction" });
          return;
        }
        case "end":
          await finish(message);
      }
    };

    const capabilities = options.capabilities ?? [];
    socket.on("open", () => {
      const withApp = config.runTokenSecret !== undefined;
      const start: StartMessage = {
        type: "start",
        runId,
        userId: options.userId,
        projectId: options.projectId,
        model: options.model,
        messages: transcript as unknown as StartMessage["messages"],
        prompt: options.prompt,
        // Com papel o servico decide o que a execucao usa (ADR 0051): o worker diz so o nome. Sem papel, vale o que o destino pediu.
        ...(options.role
          ? { role: options.role, ...(options.askUser === undefined ? {} : { askUser: options.askUser }), capabilities: [] }
          : {
              instructions: options.instructions,
              capabilities: withApp && !capabilities.includes(APP_CAPABILITY) ? [...capabilities, APP_CAPABILITY] : [...capabilities],
            }),
        // Um token por `start`: a retomada depois de uma queda assina outro, com a validade contada de novo.
        ...(config.runTokenSecret
          ? {
              mcpToken: signRunToken({
                secret: config.runTokenSecret,
                ttlMs: config.runTokenTtlMs,
                userId: options.userId,
                runId,
                projectId: options.projectId,
                role: options.role ?? FALLBACK_ROLE,
              }),
            }
          : {}),
        maxTurns: options.maxTurns,
        sessionId: options.sessionId,
        compaction: lastCompaction
          ? { seq: lastCompaction.seq, summary: lastCompaction.summary, firstKeptSeq: lastCompaction.firstKeptSeq }
          : undefined,
      };
      send(start);
    });
    socket.on("pong", () => {
      alive = true;
    });
    // As mensagens sao tratadas uma por vez, na ordem: gravar e async, e `persisted` so vai depois da gravacao.
    socket.on("message", (data) => {
      alive = true;
      queue = queue.then(() => (settled ? undefined : handle(data.toString()))).catch(fail);
    });
    socket.on("error", (error) => {
      connectError = error.message;
      options.log?.("The connection to the agent service failed", error);
    });
    socket.on("close", () => {
      // Depois das mensagens que ja chegaram: o `end` vem antes do fechamento, e so o fechamento sem `end` e queda.
      queue = queue.then(() => {
        if (settled) return;
        fail(
          new RunFailedError(
            `The connection to the agent service closed before the run ended${connectError ? ` (${connectError})` : ""}`,
            true,
          ),
        );
      });
    });
  });
}
