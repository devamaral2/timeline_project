import type { Destination } from "../destination";
import { runModelMode } from "../model/model-mode";

/**
 * O modo modelo (`POST /api/requests/model`): o turno vai ao provedor, modelo e esforco que o usuario escolheu
 * (`payload.model`); sem escolha, ao padrao do ambiente. O `ProviderTurn` do provedor roda o turno (`providers/pi.ts` para
 * anthropic, openai e openrouter; `providers/claude-code.ts` para o `claude_code`).
 */
export const modelDestination: Destination = {
  name: "model",
  run: (ctx) => runModelMode(ctx, ctx.model.choice),
};
