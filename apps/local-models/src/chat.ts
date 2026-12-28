import { type RunningModel, ModelError, tidy } from "./llama-server";

/** Uma pergunta com a resposta que o modelo deu, para ele lembrar da conversa. */
export interface Exchange {
  user: string;
  assistant: string;
}

export interface Answer {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

type Message = { role: "user" | "assistant"; content: string };

/** O que o molde de conversa do modelo pode acrescentar, em tokens. */
const TEMPLATE_MARGIN = 64;
const answerReserve = (window: number): number => Math.max(256, Math.floor(window / 4));
const messagesOf = (history: readonly Exchange[], question: string): Message[] => [
  ...history.flatMap(({ user, assistant }): Message[] => [{ role: "user", content: user }, { role: "assistant", content: assistant }]),
  { role: "user", content: question },
];

/**
 * Cabe no contexto, com espaco para a resposta? Nenhum token e menor que um byte, entao pelos bytes ja se sabe quase sempre; so o que eles
 * nao decidem e contado pelo proprio servidor, que conhece o molde e os tokens do modelo.
 */
async function fits(model: RunningModel, messages: Message[], signal: AbortSignal): Promise<boolean> {
  const budget = model.contextTokens - answerReserve(model.contextTokens) - TEMPLATE_MARGIN;
  if (messages.reduce((total, { content }) => total + Buffer.byteLength(content) + 8, 0) <= budget) return true;
  const { prompt } = (await (await ask(model, "/apply-template", { messages }, signal)).json()) as { prompt?: string };
  if (!prompt) return false;
  const { tokens } = (await (await ask(model, "/tokenize", { content: prompt, add_special: true, parse_special: true }, signal)).json()) as { tokens?: unknown[] };
  return tokens !== undefined && tokens.length <= budget;
}

/** A conversa sem as trocas mais antigas que nao cabem (busca por metades). A pergunta nunca e cortada. */
export async function fitHistory(model: RunningModel, history: readonly Exchange[], question: string, signal: AbortSignal): Promise<Message[]> {
  const without = (dropped: number) => messagesOf(history.slice(dropped), question);
  if (await fits(model, without(0), signal)) return without(0);
  if (!(await fits(model, without(history.length), signal))) throw new ModelError("context", String(model.contextTokens));
  let low = 0;
  let high = history.length;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (await fits(model, without(middle), signal)) high = middle;
    else low = middle;
  }
  return without(high);
}

/** Pergunta ao modelo e entrega o texto conforme ele escreve; o raciocinio dele nao entra na resposta. */
export async function answer(model: RunningModel, history: readonly Exchange[], question: string, signal: AbortSignal, wrote: (text: string) => void): Promise<Answer> {
  const messages = await fitHistory(model, history, question, signal);
  const response = await ask(model, "/v1/chat/completions", { messages, stream: true, stream_options: { include_usage: true }, cache_prompt: true }, signal);
  const result: Answer = { text: "" };
  for await (const line of linesOf(model, response)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    const chunk = JSON.parse(data) as {
      error?: { message?: string };
      choices?: { delta?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
    };
    if (chunk.error) throw new ModelError("request", tidy(chunk.error.message ?? ""));
    const content = chunk.choices?.[0]?.delta?.content;
    if (content) {
      result.text += content;
      wrote(result.text);
    }
    if (chunk.usage) {
      result.inputTokens = chunk.usage.prompt_tokens;
      result.outputTokens = chunk.usage.completion_tokens;
    }
  }
  return result;
}

async function ask(model: RunningModel, path: string, body: unknown, signal: AbortSignal): Promise<Response> {
  const response = await model.post(path, body, signal).catch((error: Error) => broken(model, error));
  if (response.ok) return response;
  const { error } = (await response.json().catch(() => ({}))) as { error?: { message?: string; type?: string; n_ctx?: number } };
  if (error?.type === "exceed_context_size_error") throw new ModelError("context", String(error.n_ctx ?? model.contextTokens));
  throw new ModelError("request", tidy(error?.message ?? `HTTP ${response.status}`));
}

async function* linesOf(model: RunningModel, response: Response): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for await (const chunk of response.body ?? []) {
      const lines = (rest + decoder.decode(chunk as Uint8Array, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      yield* lines;
    }
  } catch (error) {
    if (error instanceof ModelError) throw error;
    await broken(model, error as Error);
  }
  if (rest) yield rest;
}

/** A conexao com o modelo caiu: se o processo morreu, o motivo e o dele (ele o diz logo depois de a conexao fechar). */
async function broken(model: RunningModel, error: Error): Promise<never> {
  if (error.name === "AbortError") throw error;
  await new Promise((resolve) => setTimeout(resolve, 400));
  throw model.death() ?? new ModelError("process", tidy(error.message));
}
