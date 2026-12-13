import type { JobContext, JobHandler } from "./agent-worker";
import { runAgent, type RunAgentOptions } from "./run-agent";

/** O que o app decide de cada execucao de agente: o modelo, as capabilities ativas e a mensagem do usuario. */
export type AgentRunSetup = Omit<RunAgentOptions, "store" | "runId" | "fence" | "signal">;

/**
 * O handler de um job que roda um agente: `resolve` monta o modelo e as capabilities a partir da execucao (por exemplo
 * pelo `payload` e pelo agente gravado), e `runAgent` faz o resto, com a retomada da transcricao.
 */
export function createAgentRunHandler(resolve: (context: JobContext) => Promise<AgentRunSetup> | AgentRunSetup): JobHandler {
  return async (context) => {
    const setup = await resolve(context);
    return runAgent({
      ...setup,
      store: context.store,
      runId: context.run.id,
      fence: context.fence,
      signal: context.signal,
    });
  };
}
