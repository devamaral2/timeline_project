import { type AgentCommand, agentCommands, isReachable, readAgentCommand, runsOnLocalClaude } from "@repo/contracts";
import { readPersonAgents } from "@repo/domain";
import { SqlitePersonAgentStore, SqlitePersonSkillStore } from "@repo/domain/persistence";
import type { MountedRole } from "../general-agent/role-run";
import { READ_SKILL_TOOL } from "../general-agent/skills/capability";
import type { TurnContext } from "./destination";

/** O comando de skill ou de servidor MCP que abre a mensagem, com quem o pode atender, e o que a pessoa escreveu depois dele. */
export interface CalledCommand {
  command: AgentCommand;
  argument: string;
}

/**
 * O comando que este turno chama (ADR 0106), pelos agentes e skills da pessoa como estao agora. So o texto que ela escreveu na
 * rota de passos: a opcao tocada, a continuacao de um pedido de aprovacao e a conversa direta com um modelo nao chamam nada.
 */
export async function calledCommand({ turn, run, domain }: Pick<TurnContext, "turn" | "run" | "domain">): Promise<CalledCommand | undefined> {
  if (turn.route === "model" || turn.answerTo || turn.continues || !turn.text.trimStart().startsWith("/")) return undefined;
  const [{ agents }, installed] = await Promise.all([
    readPersonAgents(new SqlitePersonAgentStore(domain.database), run.userId),
    new SqlitePersonSkillStore(domain.database).list(run.userId),
  ]);
  const called = readAgentCommand(turn.text, agentCommands(agents, installed));
  // O agente no Claude (local) pode ter a skill de mesmo nome do proprio `claude`: sem outro que atenda, o texto segue como veio.
  return called && (isReachable(called.command) || !agents.some(runsOnLocalClaude)) ? called : undefined;
}

/**
 * O que o agente le junto do pedido quando a pessoa chamou um comando. Vale o que foi montado de verdade: o computador que nao ligou
 * ou o servidor fora do ar deixam o agente sem ele, e ai ele diz isso em vez de fazer de conta.
 */
export function commandNote({ command: { name, source, target }, argument }: CalledCommand, mounted: Pick<MountedRole, "skills" | "servers">): string {
  const what = source === "skill" ? `a skill "${target}"` : `o servidor MCP "${target}"`;
  if (!(source === "skill" ? mounted.skills : mounted.servers).includes(target)) {
    return `A pessoa chamou ${what} com /${name}, mas neste pedido você está sem isso (o computador pode não ter ligado, ou o serviço não respondeu). Comece dizendo isso a ela em uma frase, não faça de conta que usou, e só siga sem isso se ainda der para atender o que ela pediu.`;
  }
  return [
    source === "skill"
      ? `A pessoa chamou ${what} com /${name}: antes de começar, carregue-a com ${READ_SKILL_TOOL} e siga o que ela diz neste pedido.`
      : `A pessoa chamou ${what} com /${name}: use as ferramentas dele para atender este pedido.`,
    ...(argument ? [] : ["Ela não escreveu mais nada: veja na conversa o que falta fazer ou pergunte o que ela quer."]),
  ].join(" ");
}
