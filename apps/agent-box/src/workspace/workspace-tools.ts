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
  /** A marca da execucao nos comandos e o teto de processos deles (ver `bash.ts`). */
  marker?: string;
  processBudget?: number;
  egressProxy?: string;
}

const FILE_INSTRUCTIONS = [
  "Workspace tools (read, edit, write, bash, grep, find, ls): they act on the files of the container, inside the workspace folder only. Relative paths start at the working directory; a path outside the workspace is refused.",
  "Read a file with `read` before you edit or overwrite it: `edit` and `write` refuse a file you have not read in this run, or one that changed on disk since. `edit` takes the exact text to replace (`old_text`), which must appear once in the file: when it fails with a count of occurrences, include more surrounding lines. `read` also shows images (png, jpg, gif, webp).",
  "`bash` stops after its timeout (120 s by default) and kills what it started; destructive commands are refused with the reason. A long output comes cut to its last 2000 lines or 50 KB, with the path of a file that has the whole text, which you can read with `read`. Do not start servers or watchers that never end. The terminal has a home folder of its own for this run, and whatever a command leaves running in the background ends when the run ends.",
];

/** O que o modelo le sobre as tools (`initialize.instructions` do MCP do box); o worker o poe no prompt do coder. */
export const WORKSPACE_INSTRUCTION = [
  ...FILE_INSTRUCTIONS,
  "Browser tools (`browser_*`): a headless Chromium that belongs to this run, with its own tabs and cookies, started at the first browser call and closed when the run ends. It opens public http(s) pages only: addresses of the machine it runs on (localhost and a server you start included), of private networks and `file://` are refused. Screenshots and snapshots are saved in the `.browser/` folder of the workspace and the result names the file: look at a screenshot with `read` (it shows the image); a snapshot is text.",
].join("\n");

/** O mesmo texto para o box com tela (ADR 0065): o navegador e o da pessoa, um so, e fica. */
export const SCREEN_INSTRUCTION = [
  ...FILE_INSTRUCTIONS,
  "Browser tools (`browser_*`): the visible Chromium of the person's computer, always open and shared by all runs, with one profile: its tabs, cookies and logins are the person's and stay after the run ends. The person may see this screen. Act in their accounts only as far as the request asks. One run at a time uses the screen; while another holds it these tools fail and say so. It opens public http(s) pages only: addresses of the machine it runs on (localhost and a server you start included), of private networks and `file://` are refused. Screenshots and snapshots are saved in the `.browser/` folder of the workspace and the result names the file: look at a screenshot with `read` (it shows the image); a snapshot is text.",
  "Desktop tools (`desktop_*`): the whole screen of that same computer (windows, programs, menus and dialogs, the Chromium included), through the accessibility tree. `desktop_snapshot` returns refs such as `@s8f3k2p9:e1`; act on a ref (`desktop_click`, `desktop_type`, `desktop_press`...) and take a new snapshot after the screen changes. Input is real mouse and keyboard on the visible screen (headed). Prefer `browser_*` for what is inside a web page. `desktop_screenshot` saves the whole screen to a file: look at it with `read`. Commands run in `bash`, not on the screen; open a program there with `desktop_launch`. Same one-run-at-a-time rule as the browser tools.",
].join("\n");

/** Vai junto das instrucoes quando o box sai pelo proxy da lista (ADR 0084): sem isto um `403` do proxy parece defeito. */
export const EGRESS_INSTRUCTION =
  "Network: this computer has no direct internet and no DNS. It reaches only a list of destinations (by default package registries, GitHub and this app's sign-in), only over HTTPS, through a proxy that the terminal, git, npm/pnpm and the browser already use. Anything else is refused with 403 by the proxy (npm prints the refused name; git prints only the 403, so take the name from the URL you used); plain http, ssh and other ports do not work. Do not try to get around it: tell the person the name, which the owner can add to EGRESS_ALLOWED_HOSTS in ops/production/box-controller.yaml.";

export interface WorkspaceTools {
  tools: BoxTool[];
  /** Mata os comandos em andamento e o que os terminados deixaram rodando (a execucao acabou ou foi cancelada). */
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
  const bash = createBashTool({ paths, spill, env: options.env, marker: options.marker, processBudget: options.processBudget, egressProxy: options.egressProxy });
  return {
    tools: [createReadTool({ paths, ledger }), createEditTool({ paths, ledger }), createWriteTool({ paths, ledger }), bash.tool, createGrepTool(paths), createFindTool(paths), createLsTool(paths)],
    killRunning: bash.killRunning,
    async dispose() {
      bash.killRunning();
      await rm(spillDir, { recursive: true, force: true });
    },
  };
}
