import { type AgentFeatureId, enabledFeatures, isReachable } from "@repo/contracts";
import { isVaultKeyName } from "@repo/contracts/vault";
import { readPersonAgents } from "@repo/domain";
import { SqlitePersonAgentStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { serviceName } from "../run-keys/run-keys";
import { calledCommand } from "./called-command";
import { hasEmailCommand, parseCompactCommand } from "./commands";
import type { TurnContext } from "./destination";
import { GMAIL_META_KEY } from "./gmail";
import { recordedDecision } from "./route";

/** Quantas execucoes da conversa se olham para achar o ultimo agente que respondeu. */
const LOOKBACK = 50;

/** O comando do servidor que o texto traz, e o recurso do agente que o libera (ADR 0096). */
function commandOf(text: string): { name: string; feature: AgentFeatureId } | undefined {
  if (hasEmailCommand(text)) return { name: "/email", feature: "command.email" };
  if (parseCompactCommand(text)) return { name: "/compact", feature: "command.compact" };
  return undefined;
}

/** A conversa ja ligou o Gmail num turno anterior: nenhum agente a atende mais (ADR 0049). O `/email` deste turno nao conta. */
async function alreadyWithGmail({ store, run }: TurnContext): Promise<boolean> {
  if (!run.conversationId) return false;
  return (await store.conversations.get(run.conversationId, run.userId))?.meta[GMAIL_META_KEY] === true;
}

/** O ultimo agente da pessoa que respondeu nesta conversa. */
async function lastAgentId(ctx: TurnContext): Promise<string | undefined> {
  const { run } = ctx;
  if (!run.conversationId) return undefined;
  const runs = await ctx.store.runs.list(run.userId, { conversationId: run.conversationId, kind: run.kind, order: "desc", limit: LOOKBACK });
  for (const earlier of runs) {
    if (earlier.id >= run.id) continue;
    const agent = (await recordedDecision(ctx, earlier.id))?.agent;
    if (agent) return agent.id;
  }
  return undefined;
}

/**
 * O que responder no lugar do comando de uma skill ou de um servidor MCP que ninguem pode atender (ADR 0106): dizer por que, antes
 * de o Roteador entregar o pedido a um agente sem ele. A conversa com o Gmail nao tem agente (ADR 0049), e o servico com chave
 * precisa dela no vault.
 */
async function refusedAgentCommand(ctx: TurnContext): Promise<string | undefined> {
  const called = await calledCommand(ctx);
  if (!called) return undefined;
  const { name, source, target } = called.command;
  if (await alreadyWithGmail(ctx)) return `Esta conversa usa o Gmail, e nela os seus agentes não atendem. Para usar o /${name}, comece outra conversa.`;
  if (!isReachable(called.command)) return `Nenhum agente seu pode usar o /${name} agora. Ligue em Agentes o que ele precisa e mande de novo.`;
  if (source !== "mcp" || !isVaultKeyName(target)) return undefined;
  const key = await new SqliteVaultKeyStore(ctx.domain.database).findUsable(ctx.run.userId, target);
  return key ? undefined : `O /${name} precisa da sua chave do serviço ${serviceName(target)}. Salve no Vault e mande de novo.`;
}

/**
 * O que responder no lugar de um comando com barra que nao pode seguir; `undefined` quando pode. O `/email` e o `/compact` chegam
 * antes de haver agente para o turno, entao vale o ultimo que respondeu na conversa, como esta agora: se a pessoa desligou o
 * comando nele, ele nao roda. Sem nenhum (ou com ele removido) o comando e livre, como na conversa com um modelo ou com o Gmail,
 * que nao tem agente.
 */
export async function refusedCommand(ctx: TurnContext): Promise<string | undefined> {
  if (ctx.turn.route === "model") return undefined;
  const command = commandOf(ctx.turn.text);
  if (!command) return refusedAgentCommand(ctx);
  if (await alreadyWithGmail(ctx)) return undefined;
  const id = await lastAgentId(ctx);
  if (!id) return undefined;
  const { agents } = await readPersonAgents(new SqlitePersonAgentStore(ctx.domain.database), ctx.run.userId);
  const agent = agents.find((candidate) => candidate.id === id);
  if (!agent?.access || enabledFeatures(agent.access, agent.features).includes(command.feature)) return undefined;
  return `O ${command.name} está desligado no agente ${agent.name}, que atende esta conversa. Para usar, ligue o comando em Agentes ou comece outra conversa.`;
}
