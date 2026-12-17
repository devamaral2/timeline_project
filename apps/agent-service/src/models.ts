import {
  type ModelChoice,
  type ResolvedChoice,
  resolveBuiltinModel,
  streamAtEffort,
} from "@repo/agents/runtime";

/** Como o modelo da execucao sai do catalogo do pi, com as chaves do ambiente do servico. Nos testes, o provedor roteirizado. */
export type ResolveModel = (choice: ModelChoice) => Promise<ResolvedChoice>;

/**
 * O modelo que o worker escolheu (`start.model`) no catalogo embutido do pi, ja no esforco pedido. O servico tem as proprias
 * chaves dos provedores (ADR 0050): o worker manda so a escolha.
 */
export const resolveModelFromEnvironment: ResolveModel = async (choice) => {
  const resolved = await resolveBuiltinModel({ provider: choice.provider, model: choice.model }, { unlistedOpenRouter: true });
  const withEffort: ResolvedChoice = { ...resolved, effort: choice.effort };
  return { ...withEffort, streamFn: await streamAtEffort(withEffort) };
};
