import type { PersonAgentDto } from "@repo/contracts";

/** Um agente que a pessoa tem (spec #509). A forma e a que a API devolve. */
export type PersonAgent = PersonAgentDto;

/** A linha guardada: o pronto removido continua ali, para nao renascer. */
export interface StoredPersonAgent extends PersonAgent {
  position: number;
  removed: boolean;
}
