import type { ModelProvider, ModelSelection } from "@repo/contracts";
import { AgentRunCancelledError, FastStageError, LlmUnavailableError } from "../../api-core/agent/errors/agent.errors";
import {
  jsonReply, withSchemaInstruction, type StructuredCompletionGateway, type StructuredCompletionInput,
  type StructuredCompletionResult, type TokenUsage,
} from "../../api-core/agent/gateways/structured-completion.gateway";
import { PiModels, resolveModel, type PiModelsDeps } from "./pi-model-runtime";

export interface PiStructuredCompletionDeps extends PiModelsDeps {
  /** A chave de cada provedor. Sem a do provedor da chamada, ela falha como indisponivel. */
  keys: Partial<Record<ModelProvider, string>>;
  /** O modelo fixo do servidor, para a chamada em que a pessoa nao escolheu um. Sem ele, so a escolha da pessoa serve. */
  fixed?: Pick<ModelSelection, "provider" | "model">;
  /** O runtime de modelos dividido com o executor dos agentes; sem ele, o gateway cria o seu. */
  models?: PiModels;
  /** Para os testes: a "rede" do pi (padrao: o `fetch` global). */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** Menos que isto de orcamento nao da para uma segunda chamada: falhar logo e melhor que esperar. */
  minRetryMs?: number;
}

/** Parte do orcamento da etapa dada a primeira tentativa; o resto fica para a segunda. */
const FIRST_ATTEMPT_SHARE = 0.6;
const MIN_RETRY_MS = 500;
/** Teto de saida de uma chamada: o catalogo do pi reserva centenas de milhares de tokens por padrao. */
const MAX_OUTPUT_TOKENS = 16_000;

type Attempt =
  | { ok: true; result: StructuredCompletionResult }
  | { ok: false; reason: "timeout" | "provider" | "invalid"; error: FastStageError };

interface PayloadModel { api?: string; provider?: string }

/**
 * A chamada estruturada dos agentes de uma resposta so (spec #321, ticket #327): uma ida ao modelo, sem ferramentas,
 * pela camada de provedores do pi (`pi-ai`), no lugar do `fetch` e dos clientes de cada provedor. Serve o modelo fixo
 * do servidor ou o provedor, o modelo e o esforco que a pessoa escolheu para o pedido, com o mesmo orcamento de tempo:
 * a primeira tentativa leva uma parte e, se travar, a segunda leva o que sobrou. O que o pi nao tem como parametro
 * (o formato da resposta preso ao schema, a latencia do OpenRouter) entra pelo `onPayload`.
 */
export class PiStructuredCompletionGateway implements StructuredCompletionGateway {
  private readonly models: PiModels;

  constructor(private readonly deps: PiStructuredCompletionDeps) {
    this.models = deps.models ?? new PiModels(deps);
  }

  async complete(input: StructuredCompletionInput): Promise<StructuredCompletionResult> {
    // O Claude Code da assinatura (ADR 0037) so conversa: as chamadas estruturadas dos passos vao ao modelo do servidor.
    const selection = input.model && input.model.provider !== "claude_code" ? input.model : undefined;
    const target = selection ?? this.deps.fixed;
    if (!target) throw new LlmUnavailableError("Missing OPENROUTER_MODEL");
    const apiKey = this.deps.keys[target.provider];
    if (!apiKey) throw new LlmUnavailableError(`O provedor ${target.provider} não está ligado neste ambiente.`);

    // Uma chamada que trava (cauda do provedor, medida em ~3% das chamadas) custa o orcamento inteiro. Uma segunda
    // tentativa com o que sobrou resolve quase sempre, porque a chamada normal leva ~1 s: o orcamento total da
    // etapa continua o mesmo.
    const deadline = performance.now() + input.timeoutMs;
    const first = await this.attempt(input, target, selection, apiKey, Math.round(input.attemptMs ?? input.timeoutMs * FIRST_ATTEMPT_SHARE));
    if (first.ok) return first.result;
    const remaining = deadline - performance.now();
    if (first.reason !== "timeout" || remaining < (this.deps.minRetryMs ?? MIN_RETRY_MS)) throw first.error;
    const second = await this.attempt(input, target, selection, apiKey, Math.round(remaining));
    if (second.ok) return second.result;
    throw second.error;
  }

  private async attempt(
    input: StructuredCompletionInput,
    target: Pick<ModelSelection, "provider" | "model">,
    selection: ModelSelection | undefined,
    apiKey: string,
    timeoutMs: number,
  ): Promise<Attempt> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
    const failure = (reason: "timeout" | "provider" | "invalid", status?: number): Attempt =>
      ({ ok: false, reason, error: new FastStageError(reason, status) });
    // Cancelar nao e falha do provedor: quem pediu parou de esperar.
    const gaveUp = () => input.signal?.aborted === true;

    const { runtime } = await this.models.get();
    const model = resolveModel(runtime, target);
    if (!model) throw new LlmUnavailableError(`O modelo ${target.model} não existe no provedor ${target.provider}.`);

    // O formato da resposta vai por escrito, a menos que o provedor o prenda ao schema: o modelo fixo no OpenRouter
    // (`response_format`), a Responses API da OpenAI e a Anthropic quando quem chama pede a saida presa.
    const native = (model.api === "openai-completions" && !selection) || model.api === "openai-responses"
      || (model.api === "anthropic-messages" && input.strictSchema === true);
    const reasoning = selection ? selection.effort : input.reasoning;
    let status: number | undefined;

    let message: Awaited<ReturnType<typeof runtime.completeSimple>>;
    try {
      message = await runtime.completeSimple(model, {
        systemPrompt: native ? input.system : withSchemaInstruction(input.system, input.schema),
        messages: [{ role: "user", content: input.user, timestamp: Date.now() }],
      }, {
        apiKey, signal, maxRetries: 0, maxTokens: MAX_OUTPUT_TOKENS,
        ...(target.provider === "openrouter" ? { temperature: 0 } : {}),
        ...(reasoning ? { reasoning } : {}),
        ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
        onPayload: (payload: unknown, payloadModel: PayloadModel) => constrain(payload, payloadModel, input),
        onResponse: (response: { status: number }) => {
          if (response.status >= 400) status = response.status;
        },
      } as never);
    } catch {
      if (gaveUp()) throw new AgentRunCancelledError();
      return failure(timeout.aborted ? "timeout" : "provider", status);
    }

    if (gaveUp()) throw new AgentRunCancelledError();
    if (message.stopReason === "aborted") return failure(timeout.aborted ? "timeout" : "provider");
    if (message.stopReason === "error") return failure(timeout.aborted ? "timeout" : "provider", status);
    // Resposta cortada ou sem texto: nao e o JSON pedido.
    if (message.stopReason === "length") return failure("invalid");
    const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    let value: unknown;
    try {
      value = jsonReply(text);
    } catch {
      return failure("invalid");
    }

    const thoughts = reasoning === undefined ? "" : message.content
      .flatMap((block) => (block.type === "thinking" && block.thinking.trim() ? [block.thinking.trim()] : []))
      .join("\n\n");
    const used = message.usage;
    const usage: TokenUsage | undefined = used && (used.input || used.output)
      ? { input: used.input + (used.cacheRead ?? 0) + (used.cacheWrite ?? 0), output: used.output }
      : undefined;
    return {
      ok: true,
      result: { value, modelName: target.model, ...(thoughts ? { reasoning: thoughts } : {}), ...(usage ? { usage } : {}) },
    };
  }
}

/**
 * O formato pedido ao provedor, no corpo que o pi montou: o que a API de cada um chama de "saida estruturada". O schema
 * vai sem o modo estrito (o servidor valida a resposta); o OpenRouter ainda ordena os provedores por latencia, porque a
 * cauda de latencia pesa mais que o preco numa chamada de ~1 s.
 */
function constrain(payload: unknown, model: PayloadModel, input: StructuredCompletionInput): unknown {
  const body = payload as Record<string, unknown>;
  if (model.api === "openai-completions") {
    return {
      ...body,
      response_format: { type: "json_schema", json_schema: { name: input.schemaName, strict: false, schema: input.schema } },
      ...(model.provider === "openrouter" ? { provider: { ...(body.provider as object | undefined), sort: "latency" } } : {}),
    };
  }
  if (model.api === "openai-responses") {
    return {
      ...body,
      text: { ...(body.text as object | undefined), format: { type: "json_schema", name: input.schemaName, schema: input.schema, strict: false } },
    };
  }
  // A Anthropic aceita no maximo 16 campos com uniao de tipos na saida presa: so os schemas pequenos a pedem.
  if (model.api === "anthropic-messages" && input.strictSchema) {
    return { ...body, output_config: { ...(body.output_config as object | undefined), format: { type: "json_schema", schema: input.schema } } };
  }
  return undefined;
}
