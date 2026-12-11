/**
 * Os rotulos, em portugues, das ferramentas dos agentes de perfil (pi, ADR 0038): o que o rastro do passo mostra no lugar do
 * nome da ferramenta. As do MCP da agenda que o Hermes e o modo modelo tambem chamam seguem em `hermes-tool-labels`.
 */
const PI_TOOL_LABELS: Record<string, string> = {
  query_entities: "Consultou a agenda",
  apply_changes: "Gravou na agenda",
  save_workout: "Guardou um treino",
  save_sleep_night: "Guardou uma noite de sono",
  save_whatsapp_summary: "Guardou o resumo do WhatsApp",
  set_conversation_project: "Pôs a conversa num projeto",
  send_conversation_to_review: "Mandou a conversa para revisão",
  read_agent_file: "Leu um arquivo de agente",
  write_agent_file: "Gravou um arquivo de agente",
};

/** O rotulo de uma ferramenta de perfil pelo nome; `undefined` quando ela nao e uma delas. */
export function piToolLabel(tool: string): string | undefined {
  return PI_TOOL_LABELS[tool];
}
