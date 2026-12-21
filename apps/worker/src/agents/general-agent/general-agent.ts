import {
  type AgentRunSetup,
  createAgentRunHandler,
  type JobContext,
  type JobHandler,
  type ModelSelection,
  type ResolvedModel,
  RunFailedError,
  streamAtEffort,
} from "@repo/agents";
import { type AgentWorkspace, artifactModelOf } from "@repo/domain";
import { createDomainCapability } from "../domain-capability/domain-capability";
import { type FreeUsageOptions, openFreeRun } from "../free-usage/free-run";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { usingRunKeys, withRunKeys } from "../run-keys/run-keys";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";

/** O tipo de execucao e de job do agente geral: e por ele que o worker acha este handler. */
export const GENERAL_AGENT_KIND = "general-agent";

/** O perfil do agente geral: o que ele e e o que faz. As ferramentas vem da capability de dominio, ativa nele. */
export const GENERAL_AGENT_INSTRUCTIONS = [
  "You are the assistant of a personal timeline app. You help one user with their own tasks and notes.",
  "Do what the user asks with the tools you have, and answer in the language the user wrote in.",
  "Be brief: when the work is done, say what you did in a sentence or two.",
].join(" ");

export interface GeneralAgentOptions extends PersonRunOptions {
  workspace: AgentWorkspace;
  /** O uso gratis (spec #436): a chave do app das execucoes registradas como gratis. */
  freeUsage?: FreeUsageOptions | undefined;
}

function promptOfRun({ run }: JobContext): unknown {
  return (run.payload as { prompt?: unknown } | null)?.prompt;
}

/** O que o agente geral roda, com o modelo ja resolvido; `marked` e o modelo que assina os artefatos que ele escreve. */
function generalAgentSetup(
  options: GeneralAgentOptions,
  context: JobContext,
  resolved: ResolvedModel,
  marked: Pick<ModelSelection, "provider" | "model">,
): AgentRunSetup {
  const { run } = context;
  const prompt = promptOfRun(context);
  if (typeof prompt !== "string" || prompt.trim() === "") {
    throw new RunFailedError("The run has no prompt: its payload needs a non-empty \"prompt\"", false);
  }
  const domain = createDomainCapability({
    workspace: options.workspace,
    userId: run.userId,
    runId: run.id,
    projectId: run.projectId ?? undefined,
    model: artifactModelOf(marked.provider, marked.model),
  });
  return {
    model: resolved.model,
    streamFn: resolved.streamFn,
    instructions: GENERAL_AGENT_INSTRUCTIONS,
    capabilities: [domain],
    active: [domain.name],
    prompt,
  };
}

/** Antes de resolver o modelo, que pode renovar uma credencial fora (#446). */
function refuseSensitivePrompt(context: JobContext): void {
  const prompt = promptOfRun(context);
  if (typeof prompt === "string") refuseSensitiveData(prompt);
}

/**
 * O handler do agente geral: um agente pequeno cujo perfil compoe a capability de dominio do produto. O modelo e o padrao de
 * quem pediu, com a chave dele (spec #434): nao ha chave nem modelo no codigo nem no ambiente. A execucao registrada como
 * gratis (spec #436) roda no modelo gratis, com a chave do app e o teto de passos.
 */
export function createGeneralAgentHandler(options: GeneralAgentOptions): JobHandler {
  const asPerson = (context: JobContext) =>
    withPersonModel(options, context, async ({ model, choice, keys, signal }) => {
      const streamFn = await streamAtEffort({ ...model, effort: choice.effort });
      const setup = generalAgentSetup(options, context, { model: model.model, streamFn }, choice);
      return createAgentRunHandler(() => withRunKeys(setup, keys))({ ...context, signal });
    });

  return async (context) => {
    refuseSensitivePrompt(context);
    if ((await context.store.usage.get(context.run.id))?.credential !== "free") return asPerson(context);
    const keys = options.openKeys(context.run);
    return usingRunKeys(keys, async () => {
      const free = await openFreeRun(context, options.freeUsage ?? {}, (value) => keys.hide(value));
      if (!free) throw new RunFailedError("The free run has no model in its usage record", false);
      const resolved = await free.resolve();
      const setup = generalAgentSetup(options, context, resolved, { provider: resolved.model.provider, model: free.model });
      return createAgentRunHandler(() => withRunKeys(setup, keys))({ ...context, signal: AbortSignal.any([context.signal, free.signal]) });
    });
  };
}
