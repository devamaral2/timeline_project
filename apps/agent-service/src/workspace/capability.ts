import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentCapability } from "@repo/agents/runtime";
import { createBashTool } from "./bash";
import { createEditTool, createReadTool, createWriteTool } from "./file-tools";
import { createOutputSpill } from "./output";
import { createWorkspacePaths } from "./paths";
import { ReadLedger } from "./read-ledger";
import { createFindTool, createGrepTool, createLsTool } from "./search-tools";

export const WORKSPACE_CAPABILITY = "workspace";

export interface WorkspaceCapabilityOptions {
  /** `WORKSPACE_ROOT`: nothing outside it is read or written by the file tools. */
  root: string;
  /** The working directory (relative to the root, or absolute inside it). Default: the root. */
  cwd?: string;
  /** The environment the `bash` commands inherit from; the allowlist of `safe-env.ts` still applies. Default: the process environment. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Where the whole text of a long output goes. Default: a new folder in the temporary directory, removed with the run. */
  spillDir?: string;
}

const INSTRUCTION = [
  "Workspace tools (read, edit, write, bash, grep, find, ls): they act on the files of the container, inside the workspace folder only. Relative paths start at the working directory; a path outside the workspace is refused.",
  "Read a file with `read` before you edit or overwrite it: `edit` and `write` refuse a file you have not read in this run, or one that changed on disk since. `edit` takes the exact text to replace (`old_text`), which must appear once in the file: when it fails with a count of occurrences, include more surrounding lines.",
  "`bash` stops after its timeout (120 s by default) and kills what it started; destructive commands are refused with the reason. A long output comes cut to its last 2000 lines or 50 KB, with the path of a file that has the whole text, which you can read with `read`. Do not start servers or watchers that never end.",
].join("\n");

/**
 * A capability `workspace` (TDD item 8): as tools de arquivo e de shell do coder, confinadas a `WORKSPACE_ROOT`. So existe com o
 * servico no container (`AGENT_SERVICE_SANDBOX=container`): o `session.ts` nao a oferece fora dele. O estado de leitura (regra
 * "ler antes de editar") vale por execucao: uma execucao retomada le de novo antes de editar.
 */
export async function createWorkspaceCapability(options: WorkspaceCapabilityOptions): Promise<AgentCapability> {
  const spillDir = options.spillDir ?? join(tmpdir(), `agent-service-output-${randomUUID()}`);
  const spill = createOutputSpill(spillDir);
  const paths = await createWorkspacePaths({ root: options.root, cwd: options.cwd, readOnlyRoots: [spillDir] });
  const ledger = new ReadLedger();
  const bash = createBashTool({ paths, spill, env: options.env });
  return {
    name: WORKSPACE_CAPABILITY,
    tools: [
      createReadTool({ paths, ledger }),
      createEditTool({ paths, ledger }),
      createWriteTool({ paths, ledger }),
      bash.tool,
      createGrepTool(paths),
      createFindTool(paths),
      createLsTool(paths),
    ],
    instruction: INSTRUCTION,
    async dispose() {
      bash.killRunning();
      await rm(spillDir, { recursive: true, force: true });
    },
  };
}
