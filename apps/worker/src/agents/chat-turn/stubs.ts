import { RunFailedError } from "@repo/agents";
import type { Destination, ModelProvider, ProviderTurn } from "./destination";

/**
 * O que ocupa o lugar de um destino ou turno de provedor que a fatia dona ainda nao implementou: falha a execucao sem nova
 * tentativa, dizendo qual e. A fatia dona troca o corpo do arquivo que o exporta (ver `README.md`) e mais nada.
 */
export function notImplementedDestination(name: string): Destination {
  return {
    name,
    async run() {
      throw new RunFailedError(`The chat-turn destination "${name}" is not implemented yet`, false);
    },
  };
}

export function notImplementedProviderTurn(providers: readonly ModelProvider[]): ProviderTurn {
  return {
    providers,
    async run() {
      throw new RunFailedError(`The provider turn for ${providers.join(", ")} is not implemented yet`, false);
    },
  };
}
