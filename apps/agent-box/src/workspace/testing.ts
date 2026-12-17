import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentCapability, AnyAgentTool } from "@repo/agents/runtime";
import { createWorkspaceCapability, type WorkspaceCapabilityOptions } from "./capability";

/** SO PARA TESTES: um workspace temporario, com a capability montada sobre ele e a chamada das tools como o laco as chama. */
export interface TestWorkspace {
  base: string;
  root: string;
  outside: string;
  capability: AgentCapability;
  tool(name: string): AnyAgentTool;
  /** Chama a tool e devolve o texto do resultado; uma tool que lanca erro faz a promessa rejeitar, como `isError` no laco. */
  call(name: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  cleanup(): Promise<void>;
}

let counter = 0;

export async function createTestWorkspace(options: Partial<WorkspaceCapabilityOptions> = {}): Promise<TestWorkspace> {
  const base = await realpath(await mkdtemp(join(tmpdir(), "ws-capability-")));
  const root = join(base, "workspace");
  const outside = join(base, "outside");
  await mkdir(root);
  await mkdir(outside);
  const capability = await createWorkspaceCapability({ root, spillDir: join(base, "spill"), ...options });
  const tool = (name: string): AnyAgentTool => {
    const found = capability.tools?.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`The workspace has no tool "${name}"`);
    return found;
  };
  return {
    base,
    root,
    outside,
    capability,
    tool,
    async call(name, params, signal) {
      counter += 1;
      const result = await tool(name).execute(`call-${counter}`, params as never, signal);
      return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    },
    async cleanup() {
      await capability.dispose?.();
      await rm(base, { recursive: true, force: true });
    },
  };
}
