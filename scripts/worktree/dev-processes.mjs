// Acha e encerra a aplicacao de desenvolvimento de UMA worktree lendo o /proc,
// sem depender de lsof nem do dev.pid. Encerra so o que e da aplicacao: sessoes
// do Claude, shells, editores e testes rodando na pasta ficam de pe.
//
// Uso: node scripts/worktree/dev-processes.mjs stop <caminho-da-worktree>
//      node scripts/worktree/dev-processes.mjs worker <caminho-da-worktree>   (sai com 0 se o worker esta rodando)

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const APP_PROGRAMS = /^(node|pnpm|turbo|esbuild|next-server)$/;

// Linhas de comando dos processos que o `pnpm dev` sobe.
const APP_COMMANDS = [
  /^(\S*\/)?pnpm( run)? dev(:\S+)?(\s|$)/,
  /scripts\/onepassword\/exec\.mjs (.* )?(turbo run dev|tsx watch)/,
  // O `dev` de cada app, com o ambiente so dele (#457).
  /scripts\/onepassword\/service\.mjs\s/,
  /\/turbo(\S*)? run dev(\s|$)/,
  /^next-server\b/,
  /next\/dist\/bin\/next dev(\s|$)/,
  /tsx\/dist\/(cli\.mjs watch|loader\.mjs)\s/,
  /^(\S*\/)?node scripts\/dev\.mjs(\s|$)/,
];

// O teste tambem sobe `next dev` (e2e) e esbuild (vitest): o que descende dele nao e a aplicacao. Os do package.json rodam
// dentro da fila; os outros sao de quem chamou a ferramenta direto. So vale o script executado: o texto de um comando
// maior (a linha de um agente, por exemplo) pode citar qualquer um deles.
const TEST_SCRIPT = /(^|\/)(scripts\/gate\/slot\.sh|vitest(\.mjs)?|playwright|@playwright\/test\/cli\.js)$/;

function isTestCommand(command) {
  const [program, ...args] = command.split(" ");
  return /^(bash|sh|node)$/.test(basename(program)) && TEST_SCRIPT.test(args.find((arg) => !arg.startsWith("-")) ?? "");
}

export function isInside(path, dir) {
  return path === dir || path.startsWith(`${dir}/`);
}

// `nested` sao outras worktrees dentro de `dir` (as de .claude/worktrees ficam
// dentro da principal): o que roda nelas nao e de `dir`.
export function belongsTo(path, dir, nested = []) {
  return isInside(path, dir) && !nested.some((other) => isInside(path, other));
}

function isAppCommand(command, dir) {
  const program = basename(command.split(" ", 1)[0]);
  if (!APP_PROGRAMS.test(program)) return false;
  if (APP_COMMANDS.some((pattern) => pattern.test(command))) return true;
  // Filhos orfaos (build do Next, esbuild) so se denunciam pelo caminho.
  return command.includes(`${dir}/`) && /\/\.next\/|@esbuild\/.*--service/.test(command);
}

// Processos da aplicacao em `dir`: os reconhecidos pelo comando e a descendencia
// deles. `spared` (o proprio script e quem o chamou) nunca entra.
export function selectAppProcesses(processes, dir, { nested = [], spared = new Set() } = {}) {
  const selected = new Map();
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
  const inTest = (entry) => {
    const seen = new Set();
    for (let at = entry; at && !seen.has(at.pid); at = byPid.get(at.ppid)) {
      if (isTestCommand(at.command)) return true;
      seen.add(at.pid);
    }
    return false;
  };
  for (const entry of processes) {
    if (!spared.has(entry.pid) && belongsTo(entry.cwd, dir, nested) && isAppCommand(entry.command, dir) && !inTest(entry)) {
      selected.set(entry.pid, entry);
    }
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of processes) {
      if (!selected.has(entry.pid) && !spared.has(entry.pid) && selected.has(entry.ppid)) {
        selected.set(entry.pid, entry);
        grew = true;
      }
    }
  }
  return [...selected.values()];
}

// So os processos deste usuario tem cwd legivel; os demais ficam de fora.
export function listProcesses() {
  const processes = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      processes.push({
        pid: Number(name),
        // O nome entre parenteses pode ter espacos: os campos comecam depois dele.
        ppid: Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]),
        cwd: readlinkSync(`/proc/${name}/cwd`),
        command: readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ").trim(),
      });
    } catch {
      // Terminou durante a leitura ou e de outro usuario.
    }
  }
  return processes;
}

// O worker (apps/worker) nao escuta porta: a unica forma de saber que esta de pe e o processo. O filho do `tsx watch`
// e o `node ... src/main.ts` (ou `dist/main.js`) com cwd em apps/worker; o `tsx watch` pai sobrevive a um crash do
// filho, entao so o filho conta.
export function findWorkerProcess(processes, dir, nested = []) {
  const folder = `${dir}/apps/worker`;
  return processes.find(
    (entry) =>
      entry.cwd === folder &&
      belongsTo(entry.cwd, dir, nested) &&
      /^(\S*\/)?node /.test(entry.command) &&
      /(^|\s|\/)(src\/main\.ts|dist\/main\.js)(\s|$)/.test(entry.command) &&
      !/ watch /.test(entry.command),
  );
}

export function selfAndAncestors(processes) {
  const parents = new Map(processes.map((entry) => [entry.pid, entry.ppid]));
  const spared = new Set();
  for (let pid = process.pid; pid > 1 && !spared.has(pid); pid = parents.get(pid)) spared.add(pid);
  return spared;
}

export function worktreePaths(dir) {
  return execFileSync("git", ["-C", dir, "worktree", "list", "--porcelain"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
}

export function findAppProcesses(dir, nested = []) {
  const processes = listProcesses();
  return selectAppProcesses(processes, dir, { nested, spared: selfAndAncestors(processes) });
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function alive(pid) {
  try {
    // Zumbi ja terminou: so falta o pai recolher.
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat[stat.lastIndexOf(")") + 2] !== "Z";
  } catch {
    return false;
  }
}

async function waitForExit(pids, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (pids.some(alive)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return true;
}

// Devolve quantos processos encerrou; lanca se algum sobreviver.
export async function stopAppProcesses(dir, nested = []) {
  const found = findAppProcesses(dir, nested).map((entry) => entry.pid);
  if (found.length === 0) return 0;
  for (const pid of found) signal(pid, "SIGTERM");
  await waitForExit(found, 10_000);
  const left = [...new Set([...found.filter(alive), ...findAppProcesses(dir, nested).map((entry) => entry.pid)])];
  for (const pid of left) signal(pid, "SIGKILL");
  if (!(await waitForExit(left, 5_000))) {
    throw new Error(`Processos da aplicacao continuam no ar: ${left.filter(alive).join(", ")}`);
  }
  return found.length;
}

async function main([action, target]) {
  if (!["stop", "worker"].includes(action) || !target) throw new Error("Uso: dev-processes.mjs stop|worker <caminho-da-worktree>");
  const dir = realpathSync(target);
  const nested = worktreePaths(dir).filter((path) => path !== dir && isInside(path, dir));
  if (action === "worker") process.exit(findWorkerProcess(listProcesses(), dir, nested) ? 0 : 1);
  const count = await stopAppProcesses(dir, nested);
  console.log(count ? `Aplicacao encerrada (${count} processos).` : "Nenhum servidor desta worktree esta rodando.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
