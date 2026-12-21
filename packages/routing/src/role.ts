import { type AgentRole, FALLBACK_ROLE } from "@repo/contracts/agent-runs";
import type { AgentTools } from "./config";

export type { AgentRole };

/**
 * O papel do agente geral pelas ferramentas que a roteadora escolheu (ADR 0051 e ADR 0056). Os papeis se contem (o coder tem
 * o do researcher, que tem o do organizador), entao nenhuma escolha deixa de fora uma ferramenta pedida:
 * - nenhuma: `organizador` (tarefas, artefatos, rotinas);
 * - internet: `researcher` (o organizador mais a internet);
 * - codigo ou ambos: `coder` (o researcher mais arquivos, shell e navegador). O coder ja traz a internet, por isso codigo e
 *   ambos dao o mesmo papel; o registro guarda o que a roteadora disse.
 */
export function roleForTools(tools: AgentTools): AgentRole {
  switch (tools) {
    case "nenhuma":
      return "organizador";
    case "internet":
      return "researcher";
    case "codigo":
    case "ambos":
      return "coder";
  }
}

/** O papel quando a roteadora nao respondeu: na duvida, `researcher` (contem o organizador; errar para ele custa so tokens). */
export const UNKNOWN_TOOLS_ROLE: AgentRole = FALLBACK_ROLE;
