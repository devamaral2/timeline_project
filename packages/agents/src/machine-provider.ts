/**
 * Um computador da pessoa como provedor de modelos (ADR 0107), sem o pi: os modelos baixados nele e como entram no catalogo dela. A API
 * e o worker usam a mesma copia; quem chama o modelo e `machine-models/machine-model.ts`, so no worker.
 */
import type { ModelEffort } from "./model-catalog";
import type { ProviderSnapshot } from "./provider-catalog-repository";

/** O pedaco do relato do computador de que o catalogo precisa (o `MachineDto` dos contratos satisfaz a forma). */
export interface MachineProvider {
  id: string;
  name: string;
  online: boolean;
  models: readonly { id: string; name: string; company: string; companyId: string; state: string }[];
}

/** O prefixo e o de `@repo/contracts` (um teste da API o confere). */
const PREFIX = "machine-";
export const isMachineProvider = (id: string): boolean => id.startsWith(PREFIX);

/** O molde dos modelos locais so liga ou desliga o raciocinio: "none" responde direto, "medium" pensa antes. */
export const MACHINE_MODEL_EFFORTS: readonly ModelEffort[] = ["none", "medium"];

/** O retrato de um computador: so os modelos prontos. Sem nenhum, a lista fica vazia e uma escolha antiga le "nao esta mais disponivel". */
export function machineProviderSnapshot({ id, name, online, models }: MachineProvider): ProviderSnapshot {
  const ready = models.filter((model) => model.state === "ready");
  return {
    id: `${PREFIX}${id}`,
    name,
    defaultModel: ready[0]?.id ?? "",
    models: ready.map((model) => ({ id: model.id, name: model.name, efforts: [...MACHINE_MODEL_EFFORTS], company: { id: model.companyId, name: model.company } })),
    machine: { online },
  };
}
