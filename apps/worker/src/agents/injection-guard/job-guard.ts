import type { JobContext } from "@repo/agents";
import type { ChoiceCompletion } from "@repo/routing";
import type { LogSink, SecretMask } from "@repo/runtime";
import { createFreeModel } from "../free-model/free-model";
import { maskCapability } from "../run-keys/run-keys";
import { contentRecorder, createContentCheck, createInjectionTripwire, type InjectionTripwire } from "./guard";

/**
 * A conferencia de conteudo de uma execucao que nao e um turno de conversa (job de formatar, editar, gerar ou agendar): a mesma
 * da conversa, com o modelo barato da porta (`freeModel`; sem ele, a porta sem chave, e o conteudo fica retido) e a posse do job
 * gravando `content.blocked` e `content.withheld` no log da execucao. A mascara tira as chaves da pessoa do que chega ao modelo
 * de conferencia.
 */
export function createJobTripwire(
  { store, run, fence }: Pick<JobContext, "store" | "run" | "fence">,
  options: { freeModel?: ChoiceCompletion | undefined; mask?: SecretMask; logger?: Pick<LogSink, "warn"> } = {},
): InjectionTripwire {
  const { mask } = options;
  const tripwire = createInjectionTripwire(createContentCheck({ model: options.freeModel ?? createFreeModel() }), {
    runId: run.id,
    record: contentRecorder({ store, runId: run.id, fence, ...(mask ? { mask } : {}) }),
    ...(options.logger ? { logger: options.logger } : {}),
  });
  if (!mask) return tripwire;
  // O que vai ao modelo de conferencia ja nao carrega as chaves da pessoa.
  return {
    ...tripwire,
    guard: (capability, source, only) => tripwire.guard(maskCapability(capability, mask), source, only),
    screen: (text, origin, signal) => tripwire.screen(mask.text(text), origin, signal),
    require: (text, origin, signal) => tripwire.require(mask.text(text), origin, signal),
  };
}
