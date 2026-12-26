import type { Destination } from "../destination";
import { runModelMode } from "../model/model-mode";

/**
 * A configuracao (a roteadora a mandou para o modo modelo): o turno e respondido no modo modelo pela escolha do turno
 * (`decideModel`: a da conversa, senao o padrao da pessoa). O Claude Code da assinatura so atende o modo modelo que o
 * escolheu: aqui vale o padrao.
 */
export const configDestination: Destination = {
  name: "config",
  run: (ctx) => runModelMode(ctx, ctx.model.choice),
};
