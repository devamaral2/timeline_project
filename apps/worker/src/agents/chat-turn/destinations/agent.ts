import { lookup } from "node:dns/promises";
import {
  createNodeHttpPort,
  createSubAgentCapability,
  createWebAccessCapability,
  isCatalogProvider,
  type ModelChoice,
  RunFailedError,
  SUB_AGENT_CAPABILITY,
} from "@repo/agents";
import type { Destination, HistoryEntry, TurnContext, TurnOutcome } from "../destination";
import { chatCapabilities } from "../capabilities";
import { gmailCapabilities, usesGmail } from "../gmail";
import { ASK_USER_CAPABILITY } from "../ask-user/ask-user";
import { NO_MODEL_CONFIGURED } from "../../structured-completion/structured-completion";
import { promptOf } from "../commands";
import { GENERAL_AGENT_INSTRUCTIONS } from "../../general-agent/general-agent";
import { streamAtEffort } from "../model/reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "../model/turn-log";
import { formatNow, isoNow, TIME_ZONE } from "../time";

/** A frase de andamento do pedido que foi ao agente geral (o rotulo do passo `fallback` do pipeline antigo). */
export const AGENT_PROGRESS = "Analisando o pedido";

/** O modelo que roda o agente geral: a escolha do usuario no turno ou o padrao do ambiente. O `claude_code` e do modo modelo, nao do pi. */
function agentChoice(ctx: TurnContext): ModelChoice | undefined {
  const { requested, fallback } = ctx.model;
  return requested && requested.provider !== "claude_code" ? requested : fallback;
}

/** As trocas anteriores da conversa como texto da mensagem: so o texto, da mais antiga a mais nova (para preservar cache do sistema). */
export function historyBlock(history: readonly HistoryEntry[]): string | undefined {
  if (history.length === 0) return undefined;
  const lines = history.map((entry) => `${entry.role === "user" ? "User" : "Assistant"}: ${entry.text}`);
  return ["# Conversa anterior", "Estas sao as trocas anteriores desta conversa (so o texto). A mensagem do usuario agora e a ultima, a que voce deve responder.", "", ...lines].join("\n");
}

function agentMessage(input: { text: string; history: readonly HistoryEntry[]; now: Date }): string {
  return [
    historyBlock(input.history),
    `Now: ${formatNow(input.now)} (${isoNow(input.now)}), time zone ${TIME_ZONE}.`,
    "",
    input.text,
  ]
    .filter((part): part is string => part !== undefined)
    .join("\n\n");
}

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * O agente no servico do agente (ADR 0050), quando o worker tem `AGENT_SERVICE_URL` e a conversa nao usa o Gmail: o laco roda do
 * outro lado do WebSocket e o worker so grava. As capabilities sem dominio (`web-access`, `sub-agent`, `ask-user`) sao as que este
 * destino pede; as de dominio chegam pelo MCP do app (capability `app`, ADR 0053), que `runRemoteAgent` liga sozinho quando o
 * worker tem o segredo dos tokens por execucao (`AGENT_RUN_TOKEN_SECRET`). Sem o segredo, o agente do servico nao tem
 * ferramentas de dominio.
 */
async function runInService(ctx: TurnContext, choice: ModelChoice | undefined): Promise<TurnOutcome> {
  if (!choice) throw new RunFailedError(NO_MODEL_CONFIGURED, false);
  const history = await ctx.history();
  const catalogChoice = isCatalogProvider(choice.provider) ? choice : undefined;
  // O modelo so entra na conta de cache do `usage`; quem o resolve de verdade e o servico, com as chaves dele.
  const priced = catalogChoice ? await ctx.model.resolve(choice).then((resolved) => resolved.model, () => undefined) : undefined;
  const usageRecorder = catalogChoice ? createTurnUsageRecorder(ctx, catalogChoice, priced) : undefined;
  if (catalogChoice) await recordAnsweredBy(ctx, catalogChoice);

  try {
    const result = await (ctx.runRemoteAgent as NonNullable<TurnContext["runRemoteAgent"]>)({
      model: choice,
      instructions: GENERAL_AGENT_INSTRUCTIONS,
      capabilities: ["web-access", SUB_AGENT_CAPABILITY, ...(ctx.run.conversationId ? [ASK_USER_CAPABILITY] : [])],
      prompt: agentMessage({ text: promptOf(ctx.turn.text), history, now: ctx.run.createdAt }),
      sessionId: ctx.run.conversationId ?? ctx.run.id,
      ...(usageRecorder ? { onAssistantMessage: usageRecorder.onAssistantMessage, onCompactionUsage: usageRecorder.onCompactionUsage } : {}),
    });
    await usageRecorder?.flush();
    return { text: result.text };
  } catch (error) {
    await usageRecorder?.flush().catch(() => undefined);
    throw error;
  }
}

async function run(ctx: TurnContext): Promise<TurnOutcome> {
  await ctx.updates.write("progress", { text: AGENT_PROGRESS });
  const choice = agentChoice(ctx);
  if (ctx.runRemoteAgent && !(await usesGmail(ctx))) return runInService(ctx, choice);
  const resolved = await ctx.model.resolve(choice);
  // O raciocinio no esforco escolhido, como no modo modelo: o rastro mostra o que o modelo pensou (entradas "Pensou").
  const streamFn = await streamAtEffort(resolved);

  const domain = ctx.domain.capability();
  const web = createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses });
  // O sub-agente delega pesquisa na web; nao escreve no dominio (so o agente do turno escreve).
  const subAgent = createSubAgentCapability({ model: resolved.model, streamFn: resolved.streamFn, capabilities: [web], allow: [web.name] });

  const history = await ctx.history();
  const extras = [...chatCapabilities(ctx), ...(await gmailCapabilities(ctx))];
  const catalogChoice = choice && isCatalogProvider(choice.provider) ? choice : undefined;
  const usageRecorder = catalogChoice ? createTurnUsageRecorder(ctx, catalogChoice, resolved.model) : undefined;
  if (catalogChoice) await recordAnsweredBy(ctx, catalogChoice);

  try {
    const result = await ctx.runAgent({
      model: resolved.model,
      streamFn,
      // Prompt de sistema fixo para manter o cache de prompt valido entre rodadas e turnos.
      instructions: GENERAL_AGENT_INSTRUCTIONS,
      capabilities: [domain, web, subAgent, ...extras],
      active: [domain.name, web.name, subAgent.name, ...extras.map((capability) => capability.name)],
      prompt: agentMessage({ text: promptOf(ctx.turn.text), history, now: ctx.run.createdAt }),
      sessionId: ctx.run.conversationId ?? ctx.run.id,
      ...(usageRecorder ? { onAssistantMessage: usageRecorder.onAssistantMessage, onCompactionUsage: usageRecorder.onCompactionUsage } : {}),
    });
    await usageRecorder?.flush();
    return { text: result.text };
  } catch (error) {
    await usageRecorder?.flush().catch(() => undefined);
    throw error;
  }
}

/**
 * O agente geral (perfil `general-agent` do worker) como destino do turno: a tarefa que nenhuma rota fixa (consulta, escrita,
 * configuracao) pegou, o pedido `fallback:` e a roteadora fora do ar. Tem a capability de dominio, `web-access` e
 * `sub-agent`, e le a conversa anterior. O texto final dele e o resultado do turno.
 */
export const agentDestination: Destination = { name: "agent", run };
