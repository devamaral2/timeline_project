/**
 * O modelo que parou sem escrever nada por falta de espaco (`stopReason: "length"`): o pedido encheu o contexto, e o pi reduz o
 * teto da resposta ao que sobra, ate 1 token; ou o raciocinio gastou o teto inteiro. Repetir a chamada da no mesmo.
 */
import { isCustomProvider } from "./custom-provider";
import type { Api, AssistantMessage, Model } from "./pi";

/** O `code` do erro da execucao, como os de `model-decision.ts`. */
export const MODEL_NO_ROOM_CODE = "model_no_room";

const count = (tokens: number): string => tokens.toLocaleString("pt-BR");

/** O texto para a pessoa quando a ultima resposta saiu vazia por falta de espaco; `undefined` nas demais. */
export function noRoomProblem(
  message: AssistantMessage | undefined,
  model: Pick<Model<Api>, "name" | "provider" | "contextWindow" | "maxTokens">,
): string | undefined {
  if (message?.stopReason !== "length") return undefined;
  if (message.content.some((block) => block.type === "toolCall" || (block.type === "text" && block.text.trim() !== ""))) return undefined;

  const { input, output, cacheRead, cacheWrite } = message.usage;
  const prompt = input + cacheRead + cacheWrite;
  const custom = isCustomProvider(model.provider);
  // So o cadastro de uma API personalizada tem limites que a pessoa muda.
  if (output < model.maxTokens && prompt * 2 > model.contextWindow) {
    return (
      `O pedido ocupou ${count(prompt)} dos ${count(model.contextWindow)} tokens de contexto do modelo ${model.name}, e não sobrou espaço para a resposta. ` +
      (custom
        ? "Se o servidor dele aceitar mais, aumente o contexto em Configurações → Provedores; senão, escolha outro modelo."
        : "Comece outra conversa ou escolha um modelo com contexto maior.")
    );
  }
  return (
    `O modelo ${model.name} chegou ao limite da resposta antes de escrever. Diminua o esforço, ` +
    (custom ? "aumente a resposta máxima dele em Configurações → Provedores " : "") +
    "ou escolha outro modelo."
  );
}
