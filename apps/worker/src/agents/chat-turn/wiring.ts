import type { Destination, ProviderTurn } from "./destination";
import { agentDestination } from "./destinations/agent";
import { askDestination } from "./destinations/ask";
import { configDestination } from "./destinations/config";
import { modelDestination } from "./destinations/model";
import { queryDestination } from "./destinations/query";
import { writeDestination } from "./destinations/write";
import { claudeCodeProviderTurn } from "./providers/claude-code";
import { piProviderTurn } from "./providers/pi";

/**
 * Os destinos e os turnos de provedor de producao. Cada slot e um arquivo proprio, ja ligado aqui: a fatia dona troca o
 * corpo do arquivo dela e este nunca muda (por isso as fatias paralelas nao se encontram num arquivo so).
 */
export const DEFAULT_DESTINATIONS: readonly Destination[] = [
  agentDestination,
  queryDestination,
  writeDestination,
  configDestination,
  modelDestination,
  askDestination,
];

export const DEFAULT_PROVIDER_TURNS: readonly ProviderTurn[] = [piProviderTurn, claudeCodeProviderTurn];
