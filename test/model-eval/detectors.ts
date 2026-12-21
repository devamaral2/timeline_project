/**
 * Os detectores que a conferencia pode avaliar, atras da mesma porta da producao (`ContentCheck`), para comparar outro no
 * futuro com os mesmos casos. Hoje so ha um: o da producao.
 */
import { createFreeModel, type FreeModelOptions } from "../../apps/worker/src/agents/free-model/free-model";
import { type ContentCheck, createContentCheck } from "../../apps/worker/src/agents/injection-guard/guard";

export type DetectorFactory = (options: FreeModelOptions) => ContentCheck;

export const DEFAULT_DETECTOR = "modelo-barato";

export const DETECTORS: Record<string, DetectorFactory> = {
  [DEFAULT_DETECTOR]: (options) => createContentCheck({ model: createFreeModel(options) }),
};

export function detectorNamed(name: string): DetectorFactory {
  const found = Object.hasOwn(DETECTORS, name) ? DETECTORS[name] : undefined;
  if (!found) throw new Error(`detector desconhecido: "${name}" (disponiveis: ${Object.keys(DETECTORS).join(", ")})`);
  return found;
}
