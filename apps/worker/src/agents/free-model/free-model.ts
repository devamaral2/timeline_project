/**
 * A porta unica do modelo barato na nuvem (spec #432), sobre o OpenRouter: um texto de sistema fixo, um texto e uma lista fechada de
 * respostas; volta um item da lista ou "sem resposta" (`ChoiceCompletion` de `@repo/routing`). O modelo nao tem ferramenta nem
 * raciocina. Toda chamada exige provedor sem coleta de dados e com retencao zero: se nenhum atende, o resultado e "sem resposta",
 * nunca uma chamada sem essas condicoes.
 *
 * A chave chega de fora (`FREE_MODEL_API_KEY`, lida uma vez pela config do worker), a porta nao le o ambiente, nao registra nada e
 * nunca devolve a mensagem de um erro: ela nao aparece em log, em erro nem em resultado.
 */
import type { ChoiceCompletion, ChoiceRequest, ChoiceResult, NoAnswerReason } from "@repo/routing";

/** O modelo quando `FREE_MODEL` nao diz outro. */
export const DEFAULT_FREE_MODEL = "~deepseek/deepseek-flash-latest";
const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
/** O prazo de cada tentativa: a mediana medida fica perto de 1 s. */
export const FREE_MODEL_TIMEOUT_MS = 15_000;
/** A primeira tentativa e uma nova. */
const ATTEMPTS = 2;
/** A resposta e um JSON de um campo so; o teto protege contra um provedor que ignore o formato. */
const MAX_TOKENS = 32;

export interface FreeModelOptions {
  /** `FREE_MODEL_API_KEY`. Sem ela nenhuma chamada sai: o resultado e `no_key`. */
  apiKey?: string;
  /** `FREE_MODEL`; sem valor, `DEFAULT_FREE_MODEL`. */
  model?: string;
  /** O `fetch`; ausente, o global e lido a cada chamada (o que o ambiente troca depois, como o MSW, vale). */
  fetch?: typeof fetch;
}

function body(request: ChoiceRequest, model: string): string {
  return JSON.stringify({
    model,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.user },
    ],
    provider: { data_collection: "deny", zdr: true, require_parameters: true },
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "resposta",
        strict: true,
        schema: { type: "object", properties: { answer: { type: "string", enum: request.choices } }, required: ["answer"], additionalProperties: false },
      },
    },
    reasoning: { effort: "none" },
    max_tokens: MAX_TOKENS,
  });
}

/** O item da lista que o conteudo da mensagem traz, no formato exato pedido; qualquer outra coisa nao e resposta. */
function answerOf<C extends string>(content: unknown, choices: readonly C[]): C | undefined {
  if (typeof content !== "string") return undefined;
  try {
    const parsed = JSON.parse(content) as Record<string, unknown> | null;
    if (!parsed || Object.keys(parsed).length !== 1) return undefined;
    return choices.find((choice) => choice === parsed.answer);
  } catch {
    return undefined;
  }
}

interface Completion {
  model?: unknown;
  error?: unknown;
  choices?: { message?: { content?: unknown } }[];
}

async function attempt<C extends string>(
  send: typeof fetch,
  request: ChoiceRequest<C>,
  apiKey: string,
  model: string,
): Promise<ChoiceResult<C>> {
  const timeout = AbortSignal.timeout(request.timeoutMs ?? FREE_MODEL_TIMEOUT_MS);
  const failed = (reason: NoAnswerReason): ChoiceResult<C> => ({
    answer: null,
    reason: request.signal?.aborted ? "cancelled" : timeout.aborted ? "timeout" : reason,
  });
  try {
    const response = await send(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: body(request, model),
      signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
    });
    // 404 e como o OpenRouter diz que ninguem atende as condicoes pedidas para o modelo.
    if (!response.ok) return failed(response.status === 404 ? "no_provider" : "unavailable");
    const completion = (await response.json()) as Completion;
    if (completion.error) return failed("unavailable");
    const answer = answerOf(completion.choices?.[0]?.message?.content, request.choices);
    if (answer === undefined) return failed("out_of_list");
    return { answer, model: typeof completion.model === "string" ? completion.model : model };
  } catch {
    // A mensagem do erro nao sai daqui: o `fetch` repete o cabecalho, com a chave, num erro de cabecalho invalido.
    return failed("unavailable");
  }
}

/** A porta que o worker usa, com o que a config leu; sem a chave, o aviso do que deixa de funcionar. */
export function createWorkerFreeModel(options: FreeModelOptions, logger: { warn(message: string): void }): ChoiceCompletion {
  if (!options.apiKey?.trim()) {
    logger.warn("FREE_MODEL_API_KEY nao esta definida: a roteadora manda os pedidos ao agente geral, e o conteudo externo (web, MCPs, navegador, arquivos do box e Gmail) fica retido e nao chega ao agente");
  }
  return createFreeModel(options);
}

export function createFreeModel(options: FreeModelOptions = {}): ChoiceCompletion {
  return async <C extends string>(request: ChoiceRequest<C>): Promise<ChoiceResult<C>> => {
    const apiKey = (request.apiKey ?? options.apiKey)?.trim();
    if (!apiKey) return { answer: null, reason: "no_key" };
    const model = request.model?.trim() || options.model?.trim() || DEFAULT_FREE_MODEL;
    let result: ChoiceResult<C> = { answer: null, reason: "cancelled" };
    for (let round = 0; round < ATTEMPTS && !request.signal?.aborted; round += 1) {
      result = await attempt(options.fetch ?? globalThis.fetch, request, apiKey, model);
      if (result.answer !== null) return result;
    }
    return result;
  };
}
