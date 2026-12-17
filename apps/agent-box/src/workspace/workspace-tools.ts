import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBashTool } from "./bash";
import { createEditTool, createReadTool, createWriteTool } from "./file-tools";
import { createOutputSpill } from "./output";
import { createWorkspacePaths } from "./paths";
import { ReadLedger } from "./read-ledger";
import { createFindTool, createGrepTool, createLsTool } from "./search-tools";
import type { BoxTool } from "./tool";

export interface WorkspaceToolsOptions {
  /** A pasta do workspace (a do projeto): nada fora dela e lido nem gravado pelas tools de arquivo. */
  root: string;
  /** O diretorio de trabalho (relativo a raiz, ou absoluto dentro dela). Padrao: a raiz. */
  cwd?: string;
  /** O ambiente de onde os comandos do `bash` herdam; a lista de `safe-env.ts` ainda vale. Padrao: o ambiente do processo. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Onde o texto inteiro de uma saida longa vai (so de leitura para o modelo). Padrao: uma pasta nova no diretorio temporario. */
  spillDir?: string;
  /** Outras pastas que o modelo pode ler (nunca gravar): o pai do `spillDir` de uma execucao, para a saida de antes de um restart. */
  readOnlyRoots?: readonly string[];
}

/** O que o modelo le sobre as tools (`initialize.instructions` do MCP do box); o worker o poe no prompt do coder. */
export const WORKSPACE_INSTRUCTION = [
  "Workspace tools (read, edit, write, bash, grep, find, ls): they act on the files of the container, inside the workspace folder only. Relative paths start at the working directory; a path outside the workspace is refused.",
  "Read a file with `read` before you edit or overwrite it: `edit` and `write` refuse a file you have not read in this run, or one that changed on disk since. `edit` takes the exact text to replace (`old_text`), which must appear once in the file: when it fails with a count of occurrences, include more surrounding lines. `read` also shows images (png, jpg, gif, webp).",
  "`bash` stops after its timeout (120 s by default) and kills what it started; destructive commands are refused with the reason. A long output comes cut to its last 2000 lines or 50 KB, with the path of a file that has the whole text, which you can read with `read`. Do not start servers or watchers that never end.",
  "Browser tools (`browser_*`): a headless Chromium that belongs to this run, with its own tabs and cookies, started at the first browser call and closed when the run ends. It opens http(s) pages (a server on the container's own address works), not `file://`. Screenshots and snapshots are saved in the `.browser/` folder of the workspace and the result names the file: look at a screenshot with `read` (it shows the image); a snapshot is text.",
].join("\n");

export interface WorkspaceTools {
  tools: BoxTool[];
  /** Mata os comandos ainda em andamento (a execucao acabou ou foi cancelada com um no ar). */
  killRunning(): void;
  /** Mata o que roda e apaga as saidas longas. */
  dispose(): Promise<void>;
}

/**
 * As tools de arquivo e de shell do coder (TDD item 8), confinadas a uma pasta. O estado de leitura (regra "ler antes de editar")
 * vale por instancia, e o box mantem uma por execucao: uma execucao retomada depois de um restart le de novo antes de editar.
 */
export async function createWorkspaceTools(options: WorkspaceToolsOptions): Promise<WorkspaceTools> {
  const spillDir = options.spillDir ?? join(tmpdir(), `agent-box-output-${randomUUID()}`);
  const spill = createOutputSpill(spillDir);
  const paths = await createWorkspacePaths({ root: options.root, cwd: options.cwd, readOnlyRoots: [spillDir, ...(options.readOnlyRoots ?? [])] });
  const ledger = new ReadLedger();
  const bash = createBashTool({ paths, spill, env: options.env });
  return {
    tools: [createReadTool({ paths, ledger }), createEditTool({ paths, ledger }), createWriteTool({ paths, ledger }), bash.tool, createGrepTool(paths), createFindTool(paths), createLsTool(paths)],
    killRunning: bash.killRunning,
    async dispose() {
      bash.killRunning();
      await rm(spillDir, { recursive: true, force: true });
    },
  };
}
