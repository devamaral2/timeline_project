import { RunFailedError } from "@repo/agents";
import type { Destination, ModelProvider, ProviderTurn, ProviderTurns } from "./destination";

/** Os destinos do turno por nome. */
export interface DestinationRegistry {
  get(name: string): Destination | undefined;
  /** O destino, ou `RunFailedError` sem nova tentativa que diz quais existem. */
  require(name: string): Destination;
  names(): string[];
}

/** Monta o registro; um nome repetido e erro de montagem. */
export function createDestinationRegistry(destinations: readonly Destination[]): DestinationRegistry {
  const byName = new Map<string, Destination>();
  for (const destination of destinations) {
    if (byName.has(destination.name)) throw new Error(`Chat-turn destination "${destination.name}" is registered twice`);
    byName.set(destination.name, destination);
  }
  return {
    get: (name) => byName.get(name),
    require(name) {
      const destination = byName.get(name);
      if (!destination) {
        throw new RunFailedError(`No chat-turn destination "${name}" is registered (registered: ${[...byName.keys()].join(", ") || "none"})`, false);
      }
      return destination;
    },
    names: () => [...byName.keys()],
  };
}

/** Monta o registro dos turnos de provedor; dois turnos para o mesmo provedor e erro de montagem. */
export function createProviderRegistry(turns: readonly ProviderTurn[]): ProviderTurns {
  const byProvider = new Map<ModelProvider, ProviderTurn>();
  const catalog = turns.find((turn) => turn.catalog);
  const turnOf = (provider: ModelProvider) => byProvider.get(provider) ?? (provider === "claude_code" ? undefined : catalog);
  for (const turn of turns) {
    for (const provider of turn.providers) {
      if (byProvider.has(provider)) throw new Error(`Two provider turns serve the provider "${provider}"`);
      byProvider.set(provider, turn);
    }
  }
  return {
    get: turnOf,
    require(provider) {
      const turn = turnOf(provider);
      if (!turn) throw new RunFailedError(`No provider turn serves the provider "${provider}"`, false);
      return turn;
    },
    providers: () => [...byProvider.keys()],
  };
}
