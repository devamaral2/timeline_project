/**
 * A porta unica do modelo barato na nuvem (spec #432), sobre o OpenRouter: um texto de sistema fixo, um texto e um formato de
 * resposta (uma lista fechada, `ChoiceCompletion`, ou um esquema, `SchemaCompletion`, os dois de `@repo/routing`); volta a
 * resposta nesse formato ou "sem resposta". O modelo nao tem ferramenta nem raciocina. Toda chamada exige provedor sem coleta de dados e com retencao zero: se nenhum atende, o resultado e "sem resposta",
 * nunca uma chamada sem essas condicoes.
 *
 * A chave chega de fora (`FREE_MODEL_API_KEY`, lida uma vez pela config do worker), a porta nao le o ambiente, nao registra nada e
 * nunca devolve a mensagem de um erro: ela nao aparece em log, em erro nem em resultado.
 */
import type { ChoiceCompletion, ChoiceImage, ChoiceRequest, ChoiceResult, NoAnswerReason, SchemaCompletion, SchemaRequest, SchemaResult } from "@repo/routing";
import { z } from "zod";

/** O modelo quando `FREE_MODEL` nao diz outro. */
export const DEFAULT_FREE_MODEL = "~deepseek/deepseek-flash-latest";
/**
 * O modelo das chamadas com imagem quando `FREE_VISION_MODEL` nao diz outro (ADR 0062). Conferido na lista publica do OpenRouter em
 * 22/12/2026: entrada `text` e `image`, `structured_outputs` e `response_format`, `reasoning: none` e endpoints com retencao zero.
 * E o id fixo para onde o alias de `DEFAULT_FREE_MODEL` aponta hoje: o alias anda e `FREE_MODEL` pode ser um modelo so de texto, e
 * uma imagem nunca pode depender de nenhum dos dois.
 */
export const DEFAULT_FREE_VISION_MODEL = "deepseek/deepseek-v4.1-flash-1214";
const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
/** O prazo de cada tentativa: a mediana medida fica perto de 1 s. */
export const FREE_MODEL_TIMEOUT_MS = 15_000;
/** A primeira tentativa e uma nova. */
const ATTEMPTS = 2;
/** A resposta e um JSON de um campo so; o teto protege contra um provedor que ignore o formato. */
const MAX_TOKENS = 32;
/** O teto da resposta com esquema quando quem pede nao diz um. */
const SCHEMA_MAX_TOKENS = 512;

export interface FreeModelOptions {
  /** `FREE_MODEL_API_KEY`. Sem ela nenhuma chamada sai: o resultado e `no_key`. */
  apiKey?: string;
  /** `FREE_MODEL`; sem valor, `DEFAULT_FREE_MODEL`. */
  model?: string;
  /** `FREE_VISION_MODEL`, o modelo das chamadas com imagem; sem valor, `DEFAULT_FREE_VISION_MODEL`. */
  visionModel?: string;
  /** O `fetch`; ausente, o global e lido a cada chamada (o que o ambiente troca depois, como o MSW, vale). */
  fetch?: typeof fetch;
}

/** O que muda entre as duas formas da porta: o formato pedido ao provedor e como a resposta e lida. */
interface Format<T> {
  name: string;
  /** O JSON Schema da resposta. */
  schema: () => unknown;
  maxTokens: number;
  /** A resposta lida do conteudo ja em JSON; `undefined` quando nao e o que foi pedido. */
  read(parsed: unknown): T | undefined;
}

/** O que vale para as duas formas em cada chamada. */
type Call = Pick<ChoiceRequest, "system" | "user" | "timeoutMs" | "signal" | "model" | "apiKey" | "images">;

const IMAGE_MIME = /^image\/[a-z0-9.+-]+$/i;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Uma imagem so sai se o tipo e os bytes tem a forma exata: o que nao tem nao entra na URL `data:` da mensagem. */
const imagesAreWellFormed = (images: readonly ChoiceImage[]) => images.every((image) => IMAGE_MIME.test(image.mimeType) && BASE64.test(image.data));

/** O texto sozinho, ou o texto seguido das imagens, na ordem. */
function userContent(call: Call): unknown {
  if (!call.images?.length) return call.user;
  return [
    { type: "text", text: call.user },
    ...call.images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.data}` } })),
  ];
}

function body(call: Call, format: Format<unknown>, model: string): string {
  return JSON.stringify({
    model,
    messages: [
      { role: "system", content: call.system },
      { role: "user", content: userContent(call) },
    ],
    provider: { data_collection: "deny", zdr: true, require_parameters: true },
    response_format: {
      type: "json_schema",
      json_schema: { name: format.name, strict: true, schema: format.schema() },
    },
    reasoning: { effort: "none" },
    max_tokens: format.maxTokens,
  });
}

/** O item da lista que a resposta traz, no formato exato pedido; qualquer outra coisa nao e resposta. */
function choiceFormat<C extends string>(choices: readonly C[]): Format<C> {
  return {
    name: "resposta",
    schema: () => ({ type: "object", properties: { answer: { type: "string", enum: choices } }, required: ["answer"], additionalProperties: false }),
    maxTokens: MAX_TOKENS,
    read(parsed) {
      const fields = parsed as Record<string, unknown> | null;
      if (!fields || Object.keys(fields).length !== 1) return undefined;
      return choices.find((choice) => choice === fields.answer);
    },
  };
}

/** O nome do formato preenchido (`json_schema.name`): os testes e o e2e o reconhecem por ele. */
export const SCHEMA_FORMAT_NAME = "campos";

/** A resposta que o esquema aceita. O provedor recebe o esquema da entrada; a conferencia e a conversao sao do app. */
function schemaFormat<S extends z.ZodType>(schema: S, maxTokens: number): Format<z.output<S>> {
  return {
    name: SCHEMA_FORMAT_NAME,
    schema: () => {
      const { $schema: _dialect, ...wire } = z.toJSONSchema(schema, { io: "input" });
      return wire;
    },
    maxTokens,
    read(parsed) {
      const result = schema.safeParse(parsed);
      return result.success ? result.data : undefined;
    },
  };
}

function answerOf<T>(content: unknown, format: Format<T>): T | undefined {
  if (typeof content !== "string") return undefined;
  try {
    return format.read(JSON.parse(content));
  } catch {
    return undefined;
  }
}

interface Completion {
  model?: unknown;
  error?: unknown;
  choices?: { message?: { content?: unknown } }[];
}

type Result<T> = { answer: T; model: string } | { answer: null; reason: NoAnswerReason };

async function attempt<T>(send: typeof fetch, call: Call, format: Format<T>, apiKey: string, model: string): Promise<Result<T>> {
  const timeout = AbortSignal.timeout(call.timeoutMs ?? FREE_MODEL_TIMEOUT_MS);
  const failed = (reason: NoAnswerReason): Result<T> => ({
    answer: null,
    reason: call.signal?.aborted ? "cancelled" : timeout.aborted ? "timeout" : reason,
  });
  try {
    const response = await send(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: body(call, format, model),
      signal: call.signal ? AbortSignal.any([call.signal, timeout]) : timeout,
    });
    // 404 e como o OpenRouter diz que ninguem atende as condicoes pedidas para o modelo.
    if (response.status === 401 || response.status === 403) return failed("key_refused");
    if (!response.ok) return failed(response.status === 404 ? "no_provider" : "unavailable");
    const completion = (await response.json()) as Completion;
    if (completion.error) return failed("unavailable");
    const answer = answerOf(completion.choices?.[0]?.message?.content, format);
    if (answer === undefined) return failed("out_of_list");
    return { answer, model: typeof completion.model === "string" ? completion.model : model };
  } catch {
    // A mensagem do erro nao sai daqui: o `fetch` repete o cabecalho, com a chave, num erro de cabecalho invalido.
    return failed("unavailable");
  }
}

/** A chamada inteira: sem chave nada sai; senao a primeira tentativa e uma nova, com as mesmas condicoes (chave recusada nao repete). */
async function complete<T>(options: FreeModelOptions, call: Call, format: Format<T>): Promise<Result<T>> {
  const apiKey = (call.apiKey ?? options.apiKey)?.trim();
  if (!apiKey) return { answer: null, reason: "no_key" };
  const seesImages = (call.images?.length ?? 0) > 0;
  if (seesImages && !imagesAreWellFormed(call.images ?? [])) return { answer: null, reason: "out_of_list" };
  // Com imagem, o modelo de texto nunca serve: a escolha da chamada, o `FREE_VISION_MODEL` ou o padrao com visao.
  const model = seesImages
    ? call.model?.trim() || options.visionModel?.trim() || DEFAULT_FREE_VISION_MODEL
    : call.model?.trim() || options.model?.trim() || DEFAULT_FREE_MODEL;
  let result: Result<T> = { answer: null, reason: "cancelled" };
  for (let round = 0; round < ATTEMPTS && !call.signal?.aborted; round += 1) {
    result = await attempt(options.fetch ?? globalThis.fetch, call, format, apiKey, model);
    if (!("reason" in result) || result.reason === "key_refused") return result;
  }
  return result;
}

/** A porta que o worker usa, com o que a config leu; sem a chave, o aviso do que deixa de funcionar. */
export function createWorkerFreeModel(options: FreeModelOptions, logger: { warn(message: string): void }): ChoiceCompletion {
  if (!options.apiKey?.trim()) {
    logger.warn("FREE_MODEL_API_KEY nao esta definida: a roteadora manda os pedidos ao agente geral, o caminho rapido do banco nao roda, e o conteudo externo (web, MCPs, navegador, arquivos do box e Gmail) fica retido e nao chega ao agente, salvo para quem escolheu um modelo para o Verificador");
  }
  return createFreeModel(options);
}

/** A forma da lista fechada (`ChoiceCompletion`). */
export function createFreeModel(options: FreeModelOptions = {}): ChoiceCompletion {
  return <C extends string>(request: ChoiceRequest<C>): Promise<ChoiceResult<C>> => complete(options, request, choiceFormat(request.choices));
}

/** A forma do esquema (`SchemaCompletion`), com as mesmas opcoes e as mesmas regras. */
export function createFreeSchemaModel(options: FreeModelOptions = {}): SchemaCompletion {
  return <S extends z.ZodType>(request: SchemaRequest<S>): Promise<SchemaResult<z.output<S>>> =>
    complete(options, request, schemaFormat(request.schema, request.maxTokens ?? SCHEMA_MAX_TOKENS));
}
