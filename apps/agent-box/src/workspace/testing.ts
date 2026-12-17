import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BoxTool } from "./tool";
import { createWorkspaceTools, type WorkspaceTools, type WorkspaceToolsOptions } from "./workspace-tools";

/** SO PARA TESTES: um workspace temporario, com as tools montadas sobre ele e a chamada delas como o servidor do box as chama. */
export interface TestWorkspace {
  base: string;
  root: string;
  outside: string;
  workspace: WorkspaceTools;
  tool(name: string): BoxTool;
  /** Chama a tool e devolve o texto do resultado; uma tool que lanca erro faz a promessa rejeitar, como `isError` no servidor. */
  call(name: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  cleanup(): Promise<void>;
}

let counter = 0;

export async function createTestWorkspace(options: Partial<WorkspaceToolsOptions> = {}): Promise<TestWorkspace> {
  const base = await realpath(await mkdtemp(join(tmpdir(), "ws-tools-")));
  const root = join(base, "workspace");
  const outside = join(base, "outside");
  await mkdir(root);
  await mkdir(outside);
  const workspace = await createWorkspaceTools({ root, spillDir: join(base, "spill"), ...options });
  const tool = (name: string): BoxTool => {
    const found = workspace.tools.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`The workspace has no tool "${name}"`);
    return found;
  };
  return {
    base,
    root,
    outside,
    workspace,
    tool,
    async call(name, params, signal) {
      counter += 1;
      const result = await tool(name).execute(`call-${counter}`, params, signal);
      return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    },
    async cleanup() {
      await workspace.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
}
