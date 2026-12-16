import { lookup } from "node:dns/promises";
import { createNodeHttpPort, createSubAgentCapability, createWebAccessCapability, isCatalogProvider, type ModelChoice } from "@repo/agents";
import type { Destination, HistoryEntry, TurnContext, TurnOutcome } from "../destination";
import { chatCapabilities } from "../capabilities";
import { gmailCapabilities } from "../gmail";
import { promptOf } from "../commands";
import { GENERAL_AGENT_INSTRUCTIONS } from "../../general-agent/general-agent";
import { formatNow, isoNow, TIME_ZONE } from "../time";

/** A frase de andamento do pedido que foi ao agente geral (o rotulo do passo `fallback` do pipeline antigo). */
export const AGENT_PROGRESS = "Analisando o pedido";

/** O modelo que roda o agente geral: a escolha do usuario no turno ou o padrao do ambiente. O `claude_code` e do modo modelo, nao do pi. */
function agentChoice(ctx: TurnContext): ModelChoice | undefined {
  const { requested, fallback } = ctx.model;
  return requested && requested.provider !== "claude_code" ? requested : fallback;
}

/** As trocas anteriores da conversa como texto do prompt de sistema: so o texto, da mais antiga a mais nova (ADR 0019, item 8). */
export function historyBlock(history: readonly HistoryEntry[]): string | undefined {
  if (history.length === 0) return undefined;
  const lines = history.map((entry) => `${entry.role === "user" ? "User" : "Assistant"}: ${entry.text}`);
  return ["# Conversa anterior", "Estas sao as trocas anteriores desta conversa (so o texto). A mensagem do usuario agora e a ultima, a que voce deve responder.", "", ...lines].join("\n");
}

function instructionsOf(now: Date, history: readonly HistoryEntry[]): string {
  return [
    GENERAL_AGENT_INSTRUCTIONS,
    `Now: ${formatNow(now)} (${isoNow(now)}), time zone ${TIME_ZONE}.`,
    historyBlock(history),
  ]
    .filter((part): part is string => part !== undefined)
    .join("\n\n");
}

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> => (await lookup(hostname, { all: true })).map((entry) => entry.address);

async function run(ctx: TurnContext): Promise<TurnOutcome> {
  await ctx.updates.write("progress", { text: AGENT_PROGRESS });
  const choice = agentChoice(ctx);
  const resolved = await ctx.model.resolve(choice);

  const domain = ctx.domain.capability();
  const web = createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses });
  // O sub-agente delega pesquisa na web; nao escreve no dominio (so o agente do turno escreve).
  const subAgent = createSubAgentCapability({ model: resolved.model, streamFn: resolved.streamFn, capabilities: [web], allow: [web.name] });

  const history = await ctx.history();
  const extras = [...chatCapabilities(ctx), ...(await gmailCapabilities(ctx))];
  const result = await ctx.runAgent({
    model: resolved.model,
    streamFn: resolved.streamFn,
    instructions: instructionsOf(ctx.run.createdAt, history),
    capabilities: [domain, web, subAgent, ...extras],
    active: [domain.name, web.name, subAgent.name, ...extras.map((capability) => capability.name)],
    prompt: promptOf(ctx.turn.text),
  });

  // Quem respondeu e quanto custou, para o rastro do pedido (so provedores do catalogo: o modelo roteirizado dos testes fica de fora).
  if (choice && isCatalogProvider(choice.provider)) {
    await ctx.updates.write("answered.by", { provider: choice.provider, model: choice.model, effort: choice.effort });
    await ctx.updates.write("usage", {
      provider: choice.provider,
      model: choice.model,
      inputTokens: result.usage.input,
      outputTokens: result.usage.output,
      costUsd: result.usage.cost,
    });
  }
  return { text: result.text };
}

/**
 * O agente geral (perfil `general-agent` do worker) como destino do turno: a tarefa que nenhuma rota fixa (consulta, escrita,
 * configuracao) pegou, o pedido `fallback:` e a roteadora fora do ar. Tem a capability de dominio, `web-access` e
 * `sub-agent`, e le a conversa anterior. O texto final dele e o resultado do turno.
 */
export const agentDestination: Destination = { name: "agent", run };
