import { QUESTION_NAMES, type QuestionName, ROUTING_CONFIG, RoutingUnavailableError, type StructuredCompletion } from "@repo/routing";
import { z } from "zod";

/** Onde o JEV mora: o endereco e o modelo da roteadora. Nao e um provedor do pi. */
export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-latest";

const choiceAnswer = z.object({
  type: z.literal("choice"),
  choice: z.string(),
  confidence: z.number().min(0).max(1),
  probabilities: z.record(z.string(), z.number().min(0).max(1)),
});
const jevResponse = z.object({ model: z.string(), answers: z.record(z.string(), choiceAnswer) });

export interface JevCompletionOptions {
  /** A chave do JEV, lida a cada chamada (`JEV_API_KEY`); sem ela a porta lanca `no_api_key` sem tocar a rede. */
  apiKey?: () => string | undefined;
  /** O `fetch`; ausente, o global e lido a cada chamada (o que o ambiente troca depois, como o MSW, vale). */
  fetch?: typeof fetch;
}

/**
 * A porta `StructuredCompletion` da roteadora sobre o JEV: uma chamada HTTP com as perguntas `choice` de
 * `ROUTING_CONFIG`, respondidas em paralelo pelo provedor. O JEV nao e um modelo de chat: ele nao recebe o schema nem a
 * ferramenta; o `prompt` da roteadora (o estado do pedido em JSON) vira o `state` e cada resposta (`probabilities[choice]`)
 * vira a `probability` que o schema da roteadora espera.
 */
export function createJevCompletion(options: JevCompletionOptions = {}): StructuredCompletion {
  const apiKey = options.apiKey ?? (() => process.env.JEV_API_KEY?.trim() || undefined);

  return async (request) => {
    const key = apiKey();
    if (!key) throw new RoutingUnavailableError("no_api_key");

    const timeout = AbortSignal.timeout(request.timeoutMs ?? ROUTING_CONFIG.timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    try {
      // So as perguntas que a chamada pede: a de destino sozinha, as cinco juntas ou so as duas de papel (ADR 0051).
      const asked = request.questions ?? QUESTION_NAMES;
      const questions = Object.fromEntries(
        asked.map((name) => {
          const question = (ROUTING_CONFIG.questions as Record<string, (typeof ROUTING_CONFIG.questions)[QuestionName] | undefined>)[name];
          if (!question) throw new RoutingUnavailableError("provider");
          return [name, { type: "choice", ...question }];
        }),
      );
      const send = options.fetch ?? globalThis.fetch;
      const response = await send(JEV_ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: JEV_MODEL, state: JSON.parse(request.prompt), questions }),
        signal,
      });
      if (!response.ok) throw new Error(`JEV returned HTTP ${response.status}`);
      const parsed = jevResponse.parse(await response.json());
      const answers = Object.fromEntries(
        Object.entries(parsed.answers).map(([name, answer]) => [name, { choice: answer.choice, probability: answer.probabilities[answer.choice] ?? 0 }]),
      );
      return { value: request.schema.parse({ answers }), model: parsed.model };
    } catch (error) {
      if (request.signal?.aborted) throw error;
      throw new RoutingUnavailableError("provider");
    }
  };
}
