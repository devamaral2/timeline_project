import type { AgentCapability } from "@repo/agents/runtime";

/**
 * Uma capability que sabe quais das suas tools escrevem no dominio do app (a `app`, ADR 0053). O codemode (ADR 0054) recusa
 * essas tools dentro do script: escrita no dominio e uma chamada por vez, visivel e com a chave de idempotencia dela.
 */
export interface CapabilityWithWrites extends AgentCapability {
  readonly writeTools?: ReadonlySet<string>;
  /** Onde essas tools escrevem, para o erro do codemode; sem valor, "the app's domain". */
  readonly writesTo?: string;
}
