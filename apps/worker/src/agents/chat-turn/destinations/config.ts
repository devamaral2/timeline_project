import { RunFailedError } from "@repo/agents";
import type { Destination } from "../destination";
import { NO_MODEL_CONFIGURED } from "../../structured-completion/structured-completion";
import { runModelMode } from "../model/model-mode";

/**
 * A configuracao (a roteadora a mandou para o modo modelo): o turno e respondido pelo modelo padrao do ambiente
 * (`AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`, esforco padrao), nunca pelo que o usuario escolheu para outro pedido. O Claude Code
 * da assinatura nunca e o padrao: so atende quem o escolheu. Sem padrao no ambiente, a execucao falha sem nova tentativa.
 */
export const configDestination: Destination = {
  name: "config",
  async run(ctx) {
    const choice = ctx.model.fallback;
    if (!choice) throw new RunFailedError(NO_MODEL_CONFIGURED, false);
    if (choice.provider === "claude_code") {
      throw new RunFailedError("O Claude Code da assinatura não responde a configuração: defina um provedor do pi em AGENT_LLM_PROVIDER", false);
    }
    return runModelMode(ctx, choice);
  },
};
