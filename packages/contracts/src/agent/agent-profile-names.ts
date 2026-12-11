/**
 * Os perfis de agente (spec #321, ADR 0038): o conjunto fixo de instrucoes, skills, ferramentas, modelo padrao e limites
 * com que uma instancia do pi nasce. Esta e a unica lista deles neste pacote; a ordem e a das telas de escolha.
 */
export const AGENT_PROFILE_NAMES = ["entidades", "geral", "refeicoes", "email", "whatsapp"] as const;

/** O perfil que atendeu um turno ou um passo. Ausente nos turnos que nenhum perfil atendeu (os do Hermes antigo, a acao sobre a propria conversa). */
export type AgentProfileName = (typeof AGENT_PROFILE_NAMES)[number];
