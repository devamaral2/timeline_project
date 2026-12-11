import { loadPi } from "../pi";

/** O provedor roteirizado do pi-ai (`fauxProvider`) ligado a um `Models`: as respostas do "modelo" sao as do teste. */
export async function createFauxModel(options: { tokensPerSecond?: number } = {}) {
  const { ai } = await loadPi();
  const faux = ai.fauxProvider(options);
  const models = ai.createModels();
  models.setProvider(faux.provider);
  return {
    ai,
    faux,
    model: faux.getModel(),
    streamFn: models.streamSimple.bind(models),
  };
}

/** O que o modelo ve de prompt e de ferramentas: as mensagens de sistema da transcricao, ja somadas. */
export function systemSeenBy(context: { messages: readonly { role: string }[] }): { text: string; tools: string[] } {
  const system = context.messages.filter((message) => message.role === "system") as unknown as {
    content: string | { text: string }[];
    toolsAdded?: { name: string }[];
    toolsRemoved?: { name: string }[];
  }[];
  const text = system
    .map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text).join("")))
    .join("\n");
  const tools = new Set<string>();
  for (const message of system) {
    for (const tool of message.toolsAdded ?? []) tools.add(tool.name);
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
  }
  return { text, tools: [...tools].sort() };
}
