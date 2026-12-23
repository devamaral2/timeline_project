import type { PersonAgentKind, PersonAgentOrigin, PersonAgentTemplateDto } from "@repo/contracts";

export interface DefaultPersonAgent extends PersonAgentTemplateDto {
  origin: PersonAgentOrigin;
  kind: PersonAgentKind;
}

/** Os prontos, na ordem em que aparecem na tela. Os textos sao os do desenho (spec #509). */
export const DEFAULT_PERSON_AGENTS: readonly DefaultPersonAgent[] = [
  {
    origin: "programmer", kind: "receiver", name: "Programador", icon: "code", access: "coder",
    when: "Escrever, corrigir e explicar código", how: "Mostre a mudança antes de gravar.",
  },
  {
    origin: "researcher", kind: "receiver", name: "Pesquisador", icon: "search", access: "researcher",
    when: "Buscar e comparar na internet", how: "Diga de onde veio cada informação.",
  },
  {
    origin: "reviewer", kind: "receiver", name: "Revisor", icon: "glasses", access: "organizador",
    when: "Conferir um trabalho pronto", how: "Aponte os erros, do mais grave ao mais leve.",
  },
  { origin: "checker", kind: "checker", name: "Verificador", icon: "shield", access: null, when: "Confere o que vem da internet", how: "" },
  { origin: "helper", kind: "helper", name: "Subagente", icon: "bot", access: null, when: "Ajuda os outros agentes", how: "" },
];

/** Os exemplos que preenchem a ficha de um agente novo. */
export const PERSON_AGENT_EXAMPLES: readonly PersonAgentTemplateDto[] = [
  {
    name: "Finanças", icon: "wallet", when: "Contas, gastos e orçamento do mês",
    how: "Mostre os valores em reais e avise o que vence primeiro.", access: "organizador",
  },
  {
    name: "Estudos", icon: "graduation-cap", when: "Resumir, explicar e montar plano de estudo",
    how: "Explique com exemplos simples.", access: "researcher",
  },
  { name: "Viagens", icon: "plane", when: "Roteiros, passagens e hospedagem", how: "Compare pelo menos três opções.", access: "researcher" },
  { name: "Treino", icon: "dumbbell", when: "Exercícios, séries e descanso", how: "", access: "organizador" },
];

/** Os nomes que sao do app: a propria conversa e o Roteador. */
export const RESERVED_PERSON_AGENT_NAMES = ["Conversa", "Roteador"] as const;
