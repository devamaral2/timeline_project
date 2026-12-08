import { RetryableJobError } from "../jobs/jobs.service";
import type { AgentTraceDto, ModelProvider } from "@repo/contracts";
import { isModelProvider } from "../../api-core/dto/task.dto";
import { HermesTraceTracker, type HermesTraceEvent } from "./hermes-trace";
import { hermesMcpMarker, type HermesMcpTarget } from "./hermes-mcp-marker";

export interface HermesChatInput {
  text: string;
  /** O que o agente deve saber alem do que a pessoa escreveu (o id da conversa): segue na mesma mensagem, fora do `text` que o rastro mostra. */
  context?: string;
  /** Identifica a sessao no Hermes: a mesma sessao continua o assunto e a memoria dele. */
  sessionId: string;
  signal?: AbortSignal;
  /** Chamado a cada mudanca no rastro do turno (ferramentas, pensamentos) enquanto o Hermes trabalha. */
  onTrace?(trace: AgentTraceDto): void;
}

export interface HermesReply {
  text: string;
  trace: AgentTraceDto;
}

/** O que a fila de jobs precisa do Hermes: uma mensagem entra; o rastro sai durante o turno e o texto no fim. */
export interface HermesChat {
  chat(input: HermesChatInput): Promise<HermesReply>;
}

export interface HermesClientConfig {
  url: string;
  apiKey: string | undefined;
  /** Em desenvolvimento, o MCP que cada pedido leva consigo. Sem isto, vale o do `config.yaml` do Hermes. */
  mcp?: HermesMcpTarget;
  /** Uma resposta do Hermes pode incluir modelo e ferramentas; o padrao cobre o pior caso comum. */
  timeoutMs?: number;
  /** De quanto em quanto tempo consulta o resultado quando o stream de eventos cai. */
  pollMs?: number;
  /** Quanto esperar pelo modelo configurado no Hermes; passado o prazo, o rastro fica sem ele. */
  modelTimeoutMs?: number;
  fetch?: typeof fetch;
}

/** Configuracao ausente ou resposta recusada: repetir nao ajuda. */
export class HermesRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "HermesRequestError";
  }
}

/** O Hermes devolveu a execucao como cancelada ou interrompida: o pedido termina `interrupted`, nao `failed`. */
export class HermesRunInterruptedError extends HermesRequestError {
  constructor(message: string, status?: number) {
    super(message, status);
    this.name = "HermesRunInterruptedError";
  }
}

/** As falhas de rede em que a conexao nem chegou a existir. */
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
/** As respostas de quem recusou o turno sem recebe-lo: um erro de pedido, o excesso de chamadas ou o servidor ocupado. */
const refusedByHermes = (status: number) => (status >= 400 && status < 500) || status === 503;

const NOT_DELIVERED = new WeakSet<object>();

/** Marca a falha de um turno que comprovadamente nao chegou ao Hermes. */
export function notDelivered<T extends object>(error: T): T {
  NOT_DELIVERED.add(error);
  return error;
}

/**
 * O Hermes comprovadamente nao recebeu o turno. Sem isto, ele pode ter recebido e agido: o prazo estourou, a conexao
 * caiu depois do envio ou a execucao ja existia.
 */
export function isNotDelivered(error: unknown): boolean {
  return typeof error === "object" && error !== null && NOT_DELIVERED.has(error);
}

const neverConnected = (error: unknown): error is Error =>
  error instanceof Error && NEVER_CONNECTED.has(String((error.cause as { code?: unknown } | undefined)?.code));

const DEFAULT_TIMEOUT_MS = 150_000;
const DEFAULT_POLL_MS = 1_000;
const MODEL_TIMEOUT_MS = 3_000;
const TERMINAL = new Set(["completed", "failed", "cancelled", "interrupted"]);
const INTERRUPTED = new Set(["cancelled", "interrupted"]);

interface RunEvent {
  event?: unknown;
  error?: unknown;
  output?: unknown;
}

/**
 * Fala com o Hermes pela API de runs (`POST /v1/runs` + `GET /v1/runs/{id}/events`), sempre pela rede interna.
 * Os eventos de ferramenta e de raciocinio viram o rastro que o chat mostra.
 */
export class HermesClient implements HermesChat {
  constructor(private readonly config: HermesClientConfig) {}

  async chat({ text, context, sessionId, signal, onTrace }: HermesChatInput): Promise<HermesReply> {
    if (!this.config.apiKey) throw notDelivered(new HermesRequestError("HERMES_API_KEY is not configured"));
    const timeout = AbortSignal.timeout(this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    // Ate aqui o Hermes ainda nao agiu: uma falha de conexao pode ser repetida pela fila.
    const trace = new HermesTraceTracker(text);
    // O marcador do MCP vai por ultimo: o plugin vale o ultimo, e um escrito pela pessoa no texto nao passa por cima.
    const input = [text, context, this.config.mcp ? hermesMcpMarker(this.config.mcp) : undefined].filter(Boolean).join("\n\n");
    const runId = await this.start(input, sessionId, combined, timeout, signal);

    // O Hermes costuma fechar a execucao sem dizer o modelo: o configurado nele e lido em paralelo (a resposta o espera, no maximo o prazo da consulta).
    const configured = this.configuredModel(combined);

    // Depois de iniciada, nada e repetido: o Hermes pode ter criado ou editado entidades. Toda falha vira definitiva.
    try {
      const reply = await this.follow(runId, combined, trace, onTrace);
      return { ...reply, trace: withModel(reply.trace, await configured) };
    } catch (error) {
      void this.stop(runId);
      // O rastro fecha com a falha: e o ultimo estado que o chat ve antes de o pedido falhar.
      const reason = signal?.aborted ? "A execução foi cancelada."
        : error instanceof HermesRequestError ? error.message
          : timeout.aborted ? "Hermes timed out" : "Lost the connection to Hermes";
      const failed = trace.finish({ error: reason });
      onTrace?.(withModel(failed, await configured));
      if (signal?.aborted) throw error;
      if (error instanceof HermesRequestError) throw error;
      throw new HermesRequestError(reason);
    }
  }

  private async start(text: string, sessionId: string, signal: AbortSignal, timeout: AbortSignal, outer?: AbortSignal): Promise<string> {
    let response: Response;
    try {
      response = await this.request("POST", "/v1/runs", signal, { input: text, session_id: sessionId });
    } catch (error) {
      if (timeout.aborted && !outer?.aborted) throw new HermesRequestError("Hermes timed out");
      throw neverConnected(error) ? notDelivered(error) : error;
    }
    if (!response.ok) {
      // So 429 e 503 (nao atendeu) valem uma nova tentativa da fila; o resto e erro de configuracao ou de pedido.
      const message = `Hermes responded ${response.status}`;
      const error = response.status === 429 || response.status === 503
        ? new RetryableJobError(message)
        : new HermesRequestError(message, response.status);
      throw refusedByHermes(response.status) ? notDelivered(error) : error;
    }
    const body = (await response.json()) as { run_id?: unknown };
    if (typeof body.run_id !== "string" || !body.run_id) throw new HermesRequestError("Hermes returned no run id");
    return body.run_id;
  }

  private async follow(
    runId: string,
    signal: AbortSignal,
    trace: HermesTraceTracker,
    onTrace?: (trace: AgentTraceDto) => void,
  ): Promise<HermesReply> {
    let output: string | undefined;
    let failure: string | undefined;
    let interrupted = false;

    try {
      const events = await this.request("GET", `/v1/runs/${encodeURIComponent(runId)}/events`, signal);
      if (!events.ok || !events.body) throw new HermesRequestError(`Hermes events responded ${events.status}`);
      for await (const raw of sseData(events.body)) {
        const event = raw as RunEvent;
        if (trace.apply(raw as HermesTraceEvent)) onTrace?.(trace.snapshot());
        if (event.event === "run.completed" && typeof event.output === "string") output = event.output;
        if (event.event === "run.failed") failure = typeof event.error === "string" ? event.error : "Hermes run failed";
        if (event.event === "run.cancelled" || event.event === "run.interrupted") {
          failure = "Hermes run was cancelled";
          interrupted = true;
        }
      }
    } catch (error) {
      if (signal.aborted) throw error;
      // O stream caiu no meio: o resultado ainda esta no Hermes e se le por consulta.
    }

    if (failure) throw interrupted ? new HermesRunInterruptedError(failure) : new HermesRequestError(failure);
    if (output === undefined) output = await this.pollOutput(runId, signal);
    return { text: output, trace: trace.finish({ output }) };
  }

  private async pollOutput(runId: string, signal: AbortSignal): Promise<string> {
    for (;;) {
      signal.throwIfAborted();
      const response = await this.request("GET", `/v1/runs/${encodeURIComponent(runId)}`, signal);
      if (!response.ok) throw new HermesRequestError(`Hermes status responded ${response.status}`);
      const run = (await response.json()) as { status?: unknown; output?: unknown; error?: unknown };
      if (typeof run.status === "string" && TERMINAL.has(run.status)) {
        if (run.status === "completed" && typeof run.output === "string") return run.output;
        const message = typeof run.error === "string" ? run.error : `Hermes run ${run.status}`;
        throw INTERRUPTED.has(run.status) ? new HermesRunInterruptedError(message) : new HermesRequestError(message);
      }
      await sleep(this.config.pollMs ?? DEFAULT_POLL_MS, signal);
    }
  }

  /**
   * O modelo e o provedor configurados no Hermes (`GET /api/model/options`), melhor esforco: sem resposta no prazo, sem
   * modelo ou com um provedor que o app nao sabe nomear, nada. E o que esta configurado quando a execucao comeca, e nao
   * uma confirmacao dela: se o Hermes trocar de modelo no meio, o nome pode nao ser o que respondeu.
   */
  private async configuredModel(signal: AbortSignal): Promise<ConfiguredModel | undefined> {
    try {
      const limit = AbortSignal.timeout(this.config.modelTimeoutMs ?? MODEL_TIMEOUT_MS);
      const response = await this.request("GET", "/api/model/options?include_unconfigured=false", AbortSignal.any([signal, limit]));
      if (!response.ok) return undefined;
      const { model, provider } = (await response.json()) as { model?: unknown; provider?: unknown };
      if (typeof model !== "string" || !model || !isModelProvider(provider)) return undefined;
      return { model, provider };
    } catch {
      return undefined;
    }
  }

  /** Melhor esforco: pedir ao Hermes que pare uma execucao que o app ja nao espera. */
  private async stop(runId: string): Promise<void> {
    try {
      await this.request("POST", `/v1/runs/${encodeURIComponent(runId)}/stop`, AbortSignal.timeout(5_000), {});
    } catch {
      // Nada a fazer: o proprio Hermes limita a duracao da execucao.
    }
  }

  private request(method: "GET" | "POST", path: string, signal: AbortSignal, body?: unknown): Promise<Response> {
    return (this.config.fetch ?? fetch)(`${this.config.url.replace(/\/+$/, "")}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.config.apiKey}`,
        accept: method === "GET" && path.endsWith("/events") ? "text/event-stream" : "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  }
}

type ConfiguredModel = { model: string; provider: ModelProvider };

/** O rastro com o modelo configurado, quando a execucao nao disse o dela. */
function withModel(trace: AgentTraceDto, configured: ConfiguredModel | undefined): AgentTraceDto {
  if (!configured || trace.fields.some((field) => field.label === "Modelo")) return trace;
  return {
    ...trace,
    fields: [
      { label: "Modelo", value: configured.model },
      { label: "Provedor", value: configured.provider },
      ...trace.fields.filter((field) => field.label !== "Provedor"),
    ],
  };
}

/** Le os `data:` de um stream SSE, um objeto JSON por quadro; comentarios (`: keepalive`) e quadros invalidos saem. */
async function* sseData(stream: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data) {
        try {
          yield JSON.parse(data);
        } catch {
          // Quadro que nao e JSON: ignora.
        }
      }
      end = buffer.indexOf("\n\n");
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/** O id de sessao do Hermes por sessao do app (o primeiro pedido dela); so caracteres seguros para um cabecalho. */
export function hermesSessionId(userId: string, firstRequestId: string): string {
  return `braid-${userId}-${firstRequestId}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128);
}
