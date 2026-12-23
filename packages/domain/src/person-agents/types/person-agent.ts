import type { AgentRole, ModelSelection, PersonAgentIcon, PersonAgentKind, PersonAgentOrigin } from "@repo/contracts";

/** Um agente que a pessoa tem (spec #509). A forma e a que a API devolve. */
export interface PersonAgent {
  id: string;
  kind: PersonAgentKind;
  /** Qual dos prontos ele e; `null` no que a pessoa criou. */
  origin: PersonAgentOrigin | null;
  name: string;
  icon: PersonAgentIcon;
  when: string;
  how: string;
  /** O que pode usar, com os valores do Papel; `null` em quem trabalha por tras. */
  access: AgentRole | null;
  /** `null`: segue a conversa (no Verificador, o modelo do app). */
  model: ModelSelection | null;
}

/** A linha guardada: o pronto removido continua ali, para nao renascer. */
export interface StoredPersonAgent extends PersonAgent {
  position: number;
  removed: boolean;
}
