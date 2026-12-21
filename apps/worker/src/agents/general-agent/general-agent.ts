import { createAgentRunHandler, type JobHandler, type ModelSelection, type ResolvedModel, RunFailedError } from "@repo/agents";
import { type AgentWorkspace, artifactModelOf } from "@repo/domain";
import { createDomainCapability } from "../domain-capability/domain-capability";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { resolveConfiguredModel } from "../structured-completion/structured-completion";

/** O tipo de execucao e de job do agente geral: e por ele que o worker acha este handler. */
export const GENERAL_AGENT_KIND = "general-agent";

/** O perfil do agente geral: o que ele e e o que faz. As ferramentas vem da capability de dominio, ativa nele. */
export const GENERAL_AGENT_INSTRUCTIONS = [
  "You are the assistant of a personal timeline app. You help one user with their own tasks and notes.",
  "Do what the user asks with the tools you have, and answer in the language the user wrote in.",
  "Be brief: when the work is done, say what you did in a sentence or two.",
].join(" ");

export interface GeneralAgentOptions {
  workspace: AgentWorkspace;
  /** O provedor e o modelo do ambiente (`AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`). Ausentes, cada execucao e recusada. */
  provider?: string;
  model?: string;
  /** Como o modelo sai do catalogo; nos testes, o provedor roteirizado do pi. */
  resolveModel?: (selection: ModelSelection) => Promise<ResolvedModel>;
}

/**
 * O handler do agente geral: um agente pequeno cujo perfil compoe a capability de dominio do produto. Nao ha chave nem modelo
 * no codigo: vem do ambiente, e faltando um deles a execucao falha com a razao (sem nova tentativa) em vez de derrubar o worker.
 */
export function createGeneralAgentHandler(options: GeneralAgentOptions): JobHandler {
  return createAgentRunHandler(async ({ run }) => {
    const prompt = (run.payload as { prompt?: unknown } | null)?.prompt;
    // Antes de resolver o modelo, que pode renovar uma credencial fora (#446).
    if (typeof prompt === "string") refuseSensitiveData(prompt);
    // O modelo do ambiente vem antes do pedido: sem ele a execucao e recusada com a mesma razao de sempre.
    const resolved = await resolveConfiguredModel(options);
    const { provider, model } = options as { provider: string; model: string };

    if (typeof prompt !== "string" || prompt.trim() === "") {
      throw new RunFailedError("The run has no prompt: its payload needs a non-empty \"prompt\"", false);
    }

    const domain = createDomainCapability({
      workspace: options.workspace,
      userId: run.userId,
      runId: run.id,
      projectId: run.projectId ?? undefined,
      model: artifactModelOf(provider, model),
    });
    return {
      model: resolved.model,
      streamFn: resolved.streamFn,
      instructions: GENERAL_AGENT_INSTRUCTIONS,
      capabilities: [domain],
      active: [domain.name],
      prompt,
    };
  });
}
