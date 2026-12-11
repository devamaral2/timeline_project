import type { PiModelRuntime, PiSdk } from "../pi-sdk";

/**
 * O provedor roteirizado dos testes (spec #321): registra no runtime do pi um provedor falso, no lugar do OpenRouter, que
 * responde o que o teste combinou, na ordem, e guarda o que o pi lhe mandou (instrucoes, ferramentas, historico). Os
 * testes de agente nunca falam com um modelo de verdade; o pi e as ferramentas rodam como em producao.
 */

/** Uma resposta do "modelo": texto, ou chamadas de ferramenta (o pi as executa e volta com o resultado). */
export type ScriptedReply =
  | { text: string }
  | { calls: { name: string; args: unknown }[] }
  /** Uma chamada cujos argumentos saem do que as ferramentas ja devolveram (o texto de cada resultado, na ordem): o modelo copiando um resultado. */
  | { callFrom: { name: string; args: (toolResults: string[]) => unknown } }
  | { error: string }
  /** A resposta de dentro, depois de `ms`: uma ida lenta ao modelo (tetos de tempo, worker que morre no meio). */
  | { after: number; reply: ScriptedReply };

export const say = (text: string): ScriptedReply => ({ text });
export const callTool = (name: string, args: unknown): ScriptedReply => ({ calls: [{ name, args }] });
export const callToolFrom = (name: string, args: (toolResults: string[]) => unknown): ScriptedReply => ({ callFrom: { name, args } });
export const fail = (error: string): ScriptedReply => ({ error });
export const afterMs = (ms: number, reply: ScriptedReply): ScriptedReply => ({ after: ms, reply });

/** O id de cada chamada de ferramenta e unico no processo: um roteiro novo nunca repete o id de um anterior. */
let callSequence = 0;

/** O que o pi mandou ao modelo numa ida: e o que os testes conferem (ferramentas ativas, instrucoes, historico). */
export interface ScriptedRequest {
  systemPrompt: string;
  tools: string[];
  /** O historico enviado, uma linha por mensagem: `papel: texto`. */
  messages: string[];
  /** O provedor, o id do modelo e o nivel de raciocinio (`thinkingLevel`) com que a sessao pediu a ida. */
  provider: string;
  model: string;
  reasoning: string | undefined;
  /** O nome do schema que uma chamada estruturada (`PiStructuredCompletionGateway`) pediu; ausente nas idas de um agente. */
  schemaName?: string;
}

/** Os dados que o provedor roteirizado fala: o que o perfil usa por padrao (`provider: openrouter`). */
export const SCRIPTED_PROVIDER = "openrouter";
export const SCRIPTED_MODEL = "google/gemini-4-neon";

type Faux = {
  models: { contextWindow: number }[];
  setResponses(responses: unknown[]): void;
  appendResponses?(responses: unknown[]): void;
  getPendingResponseCount?(): number;
};

export class ScriptedPiProvider {
  /** Cada ida ao modelo, na ordem. */
  readonly requests: ScriptedRequest[] = [];
  private sdk: PiSdk | undefined;
  private fauxes: Faux[] = [];

  /**
   * Por padrao so o `openrouter`, que o perfil usa. `providers` acrescenta outros nomes de provedor (cada um com o mesmo
   * modelo roteirizado e a mesma fila de respostas), para o teste da escolha de provedor por conversa.
   */
  constructor(private readonly options: { providers?: readonly string[] } = {}) {}

  /** Passa para `PiAgentExecutor({ configureRuntime })`. */
  readonly configureRuntime = (runtime: PiModelRuntime, sdk: PiSdk): void => {
    this.sdk = sdk;
    this.fauxes = [];
    for (const name of new Set([SCRIPTED_PROVIDER, ...(this.options.providers ?? [])])) {
      // Cada um com o proprio `api`: com o padrao, o ultimo registrado levaria o fluxo dos outros.
      const faux = sdk.ai.fauxProvider({ api: `faux-${name}`, provider: name, models: [{ id: SCRIPTED_MODEL, reasoning: true }] });
      runtime.registerNativeProvider(faux.provider);
      this.fauxes.push(faux as never);
    }
    this.apply();
  };

  /** Uma janela de contexto pequena faz o pi compactar o historico logo (o resumo gasta uma resposta do roteiro). */
  setContextWindow(tokens: number): void {
    for (const faux of this.fauxes) for (const model of faux.models) model.contextWindow = tokens;
  }

  /** As respostas das proximas idas ao modelo, na ordem. Uma ida alem do combinado faz o pi falhar, o que o teste ve. */
  script(...replies: ScriptedReply[]): void {
    this.requests.length = 0;
    this.pending = replies;
    this.responder = undefined;
    this.apply();
  }

  /**
   * Responde cada ida ao modelo pelo que ela pediu, sem fila: para as chamadas estruturadas, em que a ordem das idas
   * nao e o que o teste combina e sim o schema de cada uma (`request.schemaName`).
   */
  respond(answer: (request: ScriptedRequest) => ScriptedReply): void {
    this.requests.length = 0;
    this.responder = answer;
    this.apply();
  }

  private pending: ScriptedReply[] = [];
  private responder: ((request: ScriptedRequest) => ScriptedReply) | undefined;

  /** O pi carrega o SDK na primeira execucao: um roteiro combinado antes disso espera o provedor existir. */
  private apply(): void {
    if (this.fauxes.length === 0 || !this.sdk) return;
    const { fauxAssistantMessage, fauxToolCall } = this.sdk.ai;
    const answer = (reply: ScriptedReply, index: number, history: readonly SystemOrOther[]): ReturnType<typeof fauxAssistantMessage> => {
      if ("after" in reply) return answer(reply.reply, index, history);
      if ("text" in reply) return fauxAssistantMessage(reply.text);
      if ("error" in reply) return fauxAssistantMessage([], { stopReason: "error", errorMessage: reply.error });
      if ("callFrom" in reply) {
        const { name, args } = reply.callFrom;
        const results = history.filter((message) => message.role === "toolResult").map((message) => textOf(message.content));
        return fauxAssistantMessage([fauxToolCall(name, args(results) as never, { id: `call-${++callSequence}-${index}-0` })], { stopReason: "toolUse" });
      }
      return fauxAssistantMessage(
        reply.calls.map((call, position) => fauxToolCall(call.name, call.args as never, { id: `call-${++callSequence}-${index}-${position}` })),
        { stopReason: "toolUse" },
      );
    };
    if (this.responder) {
      const responder = this.responder;
      for (const faux of this.fauxes) {
        const dynamic = async (
          context: { messages: SystemOrOther[] },
          options?: { reasoning?: string; onPayload?: (payload: unknown, model: unknown) => unknown },
          _state?: unknown,
          model?: { id: string; provider?: string },
        ) => {
          // O corpo que o provedor de verdade receberia: o `onPayload` da chamada estruturada o enriquece com o schema pedido.
          const body = await options?.onPayload?.({ messages: [] }, { api: "openai-completions", provider: SCRIPTED_PROVIDER }) as
            { response_format?: { json_schema?: { name?: string } } } | undefined;
          const request: ScriptedRequest = {
            ...requestOf(context.messages), provider: model?.provider ?? "", model: model?.id ?? "", reasoning: options?.reasoning,
            ...(body?.response_format?.json_schema?.name ? { schemaName: body.response_format.json_schema.name } : {}),
          };
          this.requests.push(request);
          // A fila do faux acaba a cada ida: o mesmo respondedor volta para a proxima.
          faux.appendResponses?.([dynamic]);
          return answer(responder(request), 0, context.messages);
        };
        faux.setResponses([dynamic]);
      }
      return;
    }
    const responses = this.pending.map((reply, index) => async (
      context: { messages: SystemOrOther[] }, options?: { reasoning?: string }, _state?: unknown, model?: { id: string; provider?: string },
    ) => {
      this.requests.push({ ...requestOf(context.messages), provider: model?.provider ?? "", model: model?.id ?? "", reasoning: options?.reasoning });
      if ("after" in reply) await new Promise((resolve) => setTimeout(resolve, reply.after));
      return answer(reply, index, context.messages);
    });
    // Todos os provedores roteirizados leem a mesma fila: o teste usa um por conversa.
    for (const faux of this.fauxes) faux.setResponses(responses);
  }
}

type SystemOrOther = { role: string; content?: unknown; sections?: Record<string, string | null>; toolsAdded?: { name: string }[]; toolsRemoved?: { name: string }[] };

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : (content as { text?: string }[] | undefined)?.map((block) => block.text ?? "").join("") ?? "";

/** O transcript do pi leva as instrucoes e as ferramentas em mensagens `system`: refazer a ordem dá o que o modelo viu. */
function requestOf(messages: readonly SystemOrOther[]): Omit<ScriptedRequest, "provider" | "model" | "reasoning"> {
  const tools = new Set<string>();
  const prompts: string[] = [];
  for (const message of messages) {
    if (message.role !== "system") continue;
    prompts.push(textOf(message.content), ...Object.values(message.sections ?? {}).flatMap((section) => (section ? [section] : [])));
    for (const tool of message.toolsAdded ?? []) tools.add(tool.name);
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
  }
  return {
    systemPrompt: prompts.join("\n"),
    tools: [...tools],
    messages: messages.filter((message) => message.role !== "system").map(describe),
  };
}

function describe(message: unknown): string {
  const { role, content } = message as { role: string; content: unknown };
  const text = typeof content === "string"
    ? content
    : (content as { type: string; text?: string; name?: string; arguments?: unknown }[]).map((block) =>
      block.type === "text" ? (block.text ?? "") : block.type === "toolCall" ? `[chamada ${block.name} ${JSON.stringify(block.arguments)}]` : `[${block.type}]`).join(" ");
  return `${role}: ${text}`;
}
