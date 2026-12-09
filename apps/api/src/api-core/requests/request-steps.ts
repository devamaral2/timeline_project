import type { AgentProfileName, RequestEditEntityType } from "@repo/contracts";

/**
 * Os agentes que a fila de passos executa. O Hermes e o modo modelo nao sao passos: o pedido muda de rota
 * (`RequestStore.handToHermes`, `RequestStore.handToModel`).
 */
/** O agente unico de escrita do chat: cria e atualiza tarefas, artefatos de texto e series num lote so. */
export const ENTITY_AGENT = "entity" as const;
/** Edicao de uma tarefa ou de um artefato de texto aberto na tela de detalhe (ADR 006): so o alvo. */
export const ENTITY_EDIT_AGENTS = ["task-edit", "artifact-edit"] as const;
/** Edicao de um alvo ja conhecido (a tela de detalhe): sem JEV, sem candidatos, so o alvo (ADR 006). */
export const TARGET_EDIT_AGENTS = ["food-edit", "sleep-edit", "training-edit", "agent-file-edit"] as const;
export const STEP_AGENTS = [ENTITY_AGENT, ...ENTITY_EDIT_AGENTS, ...TARGET_EDIT_AGENTS, "query"] as const;
/**
 * Os perfis de agente pi que rodam como passo (spec #321, ADR 0038): o agente do passo e o nome do perfil. Nao tem `.md`
 * de passo: as instrucoes moram no arquivo do perfil (`api-core/agents/profiles`). Os outros perfis entram aqui quando
 * rodam como passo.
 */
export const PROFILE_STEP_AGENTS = ["entidades", "geral", "refeicoes", "email", "whatsapp"] as const satisfies readonly AgentProfileName[];
export type ProfileStepAgent = (typeof PROFILE_STEP_AGENTS)[number];
export type StepAgent = (typeof STEP_AGENTS)[number] | ProfileStepAgent;
/**
 * Os agentes que existiam antes do agente unico de escrita e do Hermes como fallback. Nenhum passo novo nasce
 * com eles: so a leitura de pedidos antigos os encontra, e o rotulo deles continua em `ui.json`.
 */
export const LEGACY_STEP_AGENTS = [
  "task-create", "artifact-create", "recurring-task-create", "recurring-task-edit", "fallback",
] as const;
/** O agente de um passo gravado: os de hoje ou, em pedidos antigos, um dos que sairam. */
export type RequestAgent = StepAgent | (typeof LEGACY_STEP_AGENTS)[number];

export type EntityEditAgent = (typeof ENTITY_EDIT_AGENTS)[number];
export type TargetEditAgent = (typeof TARGET_EDIT_AGENTS)[number];

/** Os tipos de job da IA (ADR 0013). Todo job aponta para o pedido ou para o passo que executa. */
export const REQUEST_JOBS = {
  dispatch: "request-dispatch",
  editTarget: "request-edit-target",
  step: "request-step",
  finalize: "request-finalize",
  hermes: "hermes-turn",
  model: "model-turn",
  voice: "voice-task",
  /** O titulo da conversa, depois do primeiro turno: igual nas tres rotas. */
  chatTitle: "chat-title",
} as const;
export type RequestJobKind = (typeof REQUEST_JOBS)[keyof typeof REQUEST_JOBS];

/** A finalizacao de um mesmo pedido roda em serie: um job por vez, em ordem de criacao. */
export function finalizeConcurrencyKey(requestId: string): string {
  return `finalize:${requestId}`;
}

/**
 * `fallback: <pedido>` no chat pula o roteamento do JEV e entrega o pedido direto ao Hermes. Devolve o pedido
 * sem o prefixo, ou `null` quando a mensagem nao e esse comando (inclusive o prefixo sozinho, sem pedido).
 */
export function parseFallbackCommand(text: string): string | null {
  const request = /^\s*fallback\s*:([\s\S]*)$/i.exec(text)?.[1]?.trim();
  return request ? request : null;
}

export type EntityKind = "task" | "artifact";
export type Expected = "one" | "many";

/**
 * As perguntas de sim ou nao do JEV de entrada, uma por destino: `query` e a consulta ao banco, `write` a criacao
 * e a atualizacao de entidades, `config` a configuracao do app, que vai ao modo modelo, e `schedule` o pedido de que a
 * IA faca algo sozinha num horario (a tarefa agendada, ADR 0036), que nao e perguntado ao atender uma execucao. Sem
 * nenhum `yes`, o pedido e uma tarefa de agente e vai ao Hermes.
 *
 * As duas ultimas valem so numa conversa (`chat`) e so a rota por passos as responde, sem o Hermes e sem MCP: pedir
 * "poe esta conversa no projeto X" (`conversation_project`) e "manda esta conversa para revisao"
 * (`conversation_review`) age sobre a propria conversa, chamando na propria API os casos de uso de sempre.
 *
 * `meal` (ADR 0038) so e perguntada com os perfis pi ligados: registrar o que comeu ou perguntar as calorias ou a receita
 * de um alimento. Vai ao perfil `refeicoes` e, por ser mais especifica, vence um `yes` de `query` ou de `write` no
 * mesmo pedido (as tres perguntas respondem `yes` para "comi 200g de macarrao").
 */
export const DISPATCH_ROUTES = ["query", "write", "config", "schedule", "conversation_project", "conversation_review", "meal"] as const;
export type DispatchRoute = (typeof DISPATCH_ROUTES)[number];

/** Os destinos que agem sobre a propria conversa e respondem em texto, sem passo, sem Hermes e sem modelo. */
export const CONVERSATION_ROUTES = ["conversation_project", "conversation_review"] as const satisfies readonly DispatchRoute[];
export type ConversationRoute = (typeof CONVERSATION_ROUTES)[number];

export function isConversationRoute(route: string | undefined): route is ConversationRoute {
  return route !== undefined && (CONVERSATION_ROUTES as readonly string[]).includes(route);
}

/** O que o agente de escrita pode alterar: as entidades de sempre ou uma serie (recorrencia). */
export type CandidateKind = EntityKind | "recurrence";
export const CANDIDATE_KINDS: readonly CandidateKind[] = ["task", "artifact", "recurrence"];

/** O agente de cada tipo de entidade da tela de detalhe: a escolha e esta tabela, nao um modelo. */
export const EDIT_TARGET_AGENTS: Readonly<Record<RequestEditEntityType, StepAgent>> = {
  task: "task-edit",
  artifact: "artifact-edit",
  food_artifact: "food-edit",
  sleep_artifact: "sleep-edit",
  training_artifact: "training-edit",
  skill_artifact: "agent-file-edit",
  agent_artifact: "agent-file-edit",
};

/** O perfil de agente que um passo gravado executa; nada nos passos dos agentes de uma chamada so. */
export function profileOf(agent: string): ProfileStepAgent | undefined {
  return (PROFILE_STEP_AGENTS as readonly string[]).includes(agent) ? (agent as ProfileStepAgent) : undefined;
}

export function isAgent<T extends string>(agents: readonly T[], value: string): value is T {
  return (agents as readonly string[]).includes(value);
}
