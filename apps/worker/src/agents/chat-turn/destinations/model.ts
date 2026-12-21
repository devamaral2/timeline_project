import type { Destination } from "../destination";
import { runModelMode } from "../model/model-mode";

/**
 * O modo modelo (`POST /api/requests/model`): o turno vai ao provedor, modelo e esforco que a conversa escolheu
 * (`payload.model`); sem escolha, ao padrao da pessoa. O `ProviderTurn` do provedor roda o turno (`providers/pi.ts` para
 * os do catalogo; `providers/claude-code.ts` para o `claude_code`).
 */
export const modelDestination: Destination = {
  name: "model",
  run: (ctx) => runModelMode(ctx, ctx.model.requested?.provider === "claude_code" ? ctx.model.requested : ctx.model.choice),
};
