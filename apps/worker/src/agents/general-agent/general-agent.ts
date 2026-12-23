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
import { runOriginPort } from "@repo/agents/store";
import { type AgentWorkspace, artifactModelOf } from "@repo/domain";
import { createDomainCapability } from "../domain-capability/domain-capability";
import type { InjectionTripwire } from "../injection-guard/guard";
import { createJobTripwire } from "../injection-guard/job-guard";
import { checkerModel } from "../model-choice/checker";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { withRunKeys } from "../run-keys/run-keys";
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
  tripwire: InjectionTripwire,
): AgentRunSetup {
  const { run } = context;
  const prompt = promptOfRun(context);
  if (typeof prompt !== "string" || prompt.trim() === "") {
    throw new RunFailedError("The run has no prompt: its payload needs a non-empty \"prompt\"", false);
  }
  // O que o dominio devolve (notas, artefatos, paginas salvas) pode ter vindo de terceiros: passa pela conferencia de conteudo.
  const domain = tripwire.guard(
    createDomainCapability({
      workspace: options.workspace,
      userId: run.userId,
      runId: run.id,
      projectId: run.projectId ?? undefined,
      model: artifactModelOf(marked.provider, marked.model),
      origins: runOriginPort(context.store.runs, run.id, run.userId),
    }),
    "app",
  );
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
  return async (context) => {
    refuseSensitivePrompt(context);
    return withPersonModel(options, context, async ({ model, choice, keys, signal }) => {
      const streamFn = await streamAtEffort({ ...model, effort: choice.effort });
      const tripwire = createJobTripwire(context, { model: checkerModel(options, context.run.userId, keys), mask: keys.mask });
      const setup = generalAgentSetup(options, context, { model: model.model, streamFn }, choice, tripwire);
      // O primeiro sim da conferencia aborta o sinal com o motivo, e o laco sobe o motivo como o erro da execucao.
      return createAgentRunHandler(() => withRunKeys(setup, keys))({ ...context, signal: AbortSignal.any([signal, tripwire.signal]) });
    });
  };
}
