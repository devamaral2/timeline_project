/**
 * O que a pessoa deixou o agente usar (ADR 0096), aplicado a uma execucao. O papel diz o maximo; daqui so sai menos. O corte e na
 * montagem: a ferramenta desligada nao chega ao modelo, nem pelo codemode, nem pelo sub-agente, que recebem as capabilities ja
 * cortadas.
 */
import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { AGENT_FEATURES, type AgentFeatureCover, type AgentFeatureId, agentFeatureLabel, defaultFeaturesOf, enabledFeatures, isAgentFeatureId } from "@repo/contracts";
import type { AgentRole, RoutedAgent } from "@repo/contracts/agent-runs";
import type { CapabilityWithWrites } from "../capabilities/write-tools";
import { programRefusal, refusedPrograms } from "./terminal-programs";

export interface RunFeatures {
  /** O papel com que a execucao abre: o `coder` sem nenhum recurso do computador nao o liga, e roda como `researcher`. */
  readonly role: AgentRole;
  /** O papel de onde saem os servidores MCP e as skills: o do agente, ainda que ele nao use o computador. */
  readonly offersRole: AgentRole | undefined;
  allowsTool(name: string): boolean;
  allowsServer(name: string): boolean;
  allowsSkill(name: string): boolean;
  /** A capability so com o que esta ligado; `undefined` quando nao sobra nenhuma ferramenta dela. */
  narrow<Capability extends AgentCapability>(capability: Capability): Capability | undefined;
  /** O que o prompt diz do que a pessoa desligou, para o agente nao prometer o que nao tem. */
  readonly note: string | undefined;
}

const covers = ({ tools, toolPrefix }: AgentFeatureCover, name: string): boolean =>
  Boolean(tools?.includes(name) || (toolPrefix && name.startsWith(toolPrefix)));

const SPECS: readonly { id: string; group: string; covers: AgentFeatureCover; optIn?: boolean }[] = AGENT_FEATURES;
const isOptIn = (tool: string): boolean => SPECS.some((spec) => spec.optIn === true && covers(spec.covers, tool));

/** Sem ajuste da pessoa (e na Conversa, que nao e um agente dela): o papel inteiro, menos o que so ela liga, como apagar (ADR 0109). */
const everything = (role: AgentRole): RunFeatures => ({
  role,
  offersRole: undefined,
  allowsTool: (name) => !isOptIn(name),
  allowsServer: () => true,
  allowsSkill: () => true,
  narrow: (capability) => capability,
  note: undefined,
});

/** O nome do programa que o `desktop_launch` abre; o que nao e texto vira um nome que nenhuma lista tem. */
const launched = (params: unknown): string => String((params as { app?: unknown } | null)?.app ?? "");

/** O terminal e o que abre programas na tela so rodam o que esta na lista. */
function withPrograms(tool: AnyAgentTool, programs: readonly string[]): AnyAgentTool {
  const refusalOf =
    tool.name === "bash"
      ? (params: unknown) => programRefusal(String((params as { command?: unknown } | null)?.command ?? ""), programs)
      : tool.name === "desktop_launch"
        ? (params: unknown) => refusedPrograms([launched(params)], programs)
        : undefined;
  if (!refusalOf) return tool;
  return {
    ...tool,
    execute: async (toolCallId, params, signal, onUpdate) => {
      const refusal = refusalOf(params);
      if (refusal) throw new Error(refusal);
      return tool.execute(toolCallId, params, signal, onUpdate);
    },
  };
}

/** Onde a lista de programas vale: no terminal ou, sem ele, no que a tela inteira abre. */
function programsNote(programs: readonly string[], terminal: boolean): string {
  const list = programs.join(", ");
  if (!terminal) return `Na tela, ${list ? `só abra: ${list}` : "não abra nenhum programa"}. Outro programa é recusado.`;
  return `No terminal, só rode: ${list || "os comandos do próprio shell (cd, echo)"}. Outro programa é recusado.`;
}

function noteOf(off: readonly string[], programs: readonly string[] | undefined, terminal: boolean): string {
  return [
    "## O que a pessoa desligou neste agente",
    ...(off.length > 0
      ? [`Você não tem: ${off.join("; ")}. Isto vale mais que qualquer instrução que cite essas ferramentas. Se o pedido precisar de uma delas, diga isso em uma frase e que dá para ligar em Agentes.`]
      : []),
    ...(programs ? [programsNote(programs, terminal)] : []),
  ].join("\n\n");
}

export function runFeatures(role: AgentRole, agent: Pick<RoutedAgent, "features" | "programs"> | undefined): RunFeatures {
  const features = agent?.features;
  if (!features && !agent?.programs) return everything(role);
  const on = new Set(enabledFeatures(role, features?.filter(isAgentFeatureId) ?? null));
  const enabled = SPECS.filter((spec) => on.has(spec.id as never));
  const withoutComputer = role === "coder" && !enabled.some((spec) => spec.group === "computer");
  // Uma ferramenta que nenhum recurso cobre fica de fora: quem ajustou o agente so tem o que escolheu.
  const allowsTool = (name: string) => {
    const owners = SPECS.filter((spec) => covers(spec.covers, name));
    return owners.length > 0 && owners.every((spec) => on.has(spec.id as never));
  };
  const terminal = role === "coder" && on.has("computer.terminal");
  const programs = role === "coder" && (terminal || on.has("computer.desktop")) ? agent?.programs : undefined;
  // Uma skill desligada nao falta ao pedido: o agente faz o trabalho sem ela, e nao tem o que avisar. O que so a pessoa liga, tambem nao.
  const off = SPECS.filter((spec) => spec.group !== "skills" && defaultFeaturesOf(role).includes(spec.id as never) && !on.has(spec.id as never)).map((spec) => spec.id as AgentFeatureId);
  return {
    role: withoutComputer ? "researcher" : role,
    offersRole: withoutComputer ? role : undefined,
    allowsTool,
    allowsServer: (name) => enabled.some((spec) => spec.covers.mcpServer === name),
    allowsSkill: (name) => enabled.some((spec) => spec.covers.skill === name),
    narrow(capability) {
      if (!capability.tools?.length) return capability;
      const tools = capability.tools.filter((tool) => allowsTool(tool.name)).map((tool) => (programs ? withPrograms(tool, programs) : tool));
      if (tools.length === 0) return undefined;
      // Os campos um a um, como na conferencia de conteudo: o `dispose` de uma capability de classe esta no prototipo.
      const { writeTools, writesTo } = capability as CapabilityWithWrites;
      return {
        ...capability,
        tools,
        ...(capability.dispose ? { dispose: () => capability.dispose?.() } : {}),
        ...(writeTools ? { writeTools } : {}),
        ...(writesTo !== undefined ? { writesTo } : {}),
      };
    },
    note: off.length > 0 || programs ? noteOf(off.map(agentFeatureLabel), programs, terminal) : undefined,
  };
}
