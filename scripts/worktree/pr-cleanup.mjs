// Limpa as worktrees cuja PR foi fechada ou recebeu merge. Roda por um timer do
// systemd (pr-cleanup-install.sh), porque nao ha hook do Claude Code para isso.
// Um chat aberto segura a worktree: no app do Claude, ate ser arquivado (opcao
// "Auto-archive sessions when their pull request closes"); no T3 Code, ate ser
// encerrado (settle), arquivado ou apagado.
//
// Para cada worktree (nunca a principal) cujo commit atual e o ultimo de uma PR
// encerrada:
//   1. encerra a aplicacao, uma vez so (religar depois e respeitado);
//   2. remove a worktree (teardown.sh, que apaga os bancos SQLite dela) se ela
//      estiver limpa e sem uso;
//   3. apaga a branch do PR: a local sempre, a remota so quando houve merge (num
//      PR fechado sem merge os commits so existem nela).
// Se alguma foi removida e BRAID_AFTER_REMOVAL_UNIT nomeia um servico (o timer
// define o do APK, ver android-release.mjs), dispara esse servico no fim.
//
// Uso: node scripts/worktree/pr-cleanup.mjs [--dry-run]

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { stateFiles } from "./android-release.mjs";
import {
  belongsTo,
  findAppProcesses,
  isInside,
  listProcesses,
  selectAppProcesses,
  selfAndAncestors,
  stopAppProcesses,
} from "./dev-processes.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
// Guarda o commit cuja PR ja foi tratada; .agents/runtime/ e ignorado pelo git.
const MARKER = ".agents/runtime/pr-encerrada";

export function parseWorktrees(porcelain) {
  return porcelain
    .split("\n\n")
    .filter((block) => block.startsWith("worktree "))
    .map((block) => {
      const fields = new Map(
        block.split("\n").map((line) => {
          const space = line.indexOf(" ");
          return space === -1 ? [line, ""] : [line.slice(0, space), line.slice(space + 1)];
        }),
      );
      return {
        path: fields.get("worktree"),
        head: fields.get("HEAD"),
        branch: fields.get("branch")?.replace(/^refs\/heads\//, ""),
        locked: fields.has("locked"),
      };
    });
}

// A PR vale pelo commit, nao pelo nome da branch: uma worktree reaproveitada em
// outro trabalho (ou com commit novo depois do merge) nao casa. O mesmo commit
// numa PR aberta segura a worktree.
export function closedPullRequest(head, pullRequests) {
  const matches = pullRequests.filter((pr) => pr.headRefOid === head);
  if (matches.some((pr) => pr.state === "OPEN")) return undefined;
  return matches[0];
}

// A branch do PR acompanha a worktree. A de um fork fica de fora: o nome dela
// nao e o deste repositorio, e apagar por nome poderia atingir outra branch. A
// branch da principal nunca entra, nem quando o nome coincide.
export function branchToDelete(pr, mainBranch) {
  if (!pr || pr.isCrossRepository || !pr.headRefName) return undefined;
  return pr.headRefName === mainBranch ? undefined : pr.headRefName;
}

// A branch so sai quando ainda aponta para o commit da PR: se alguem
// reaproveitou o nome para outro trabalho, ela fica.
export function pointsTo(tip, head) {
  return Boolean(tip) && tip === head;
}

// A remota so sai com merge: num PR fechado sem merge ela e o unico lugar dos
// commits.
export function remoteBranchRemovable({ state, tip, head }) {
  return state === "MERGED" && pointsTo(tip, head);
}

// Por que a worktree ainda nao pode ser removida; undefined quando pode.
export function removalBlocker({ locked, dirty, occupants, openSessions }) {
  if (locked) return "esta travada no git";
  if (dirty) return "tem mudancas nao commitadas";
  if (openSessions.length) return `tem chat aberto (${openSessions.join(", ")})`;
  if (occupants.length) return `tem processos abertos nela (PIDs ${occupants.join(", ")})`;
  return undefined;
}

// Chats nao arquivados do app desktop. Sem a pasta (so CLI) nao ha o que
// conferir; arquivo ilegivel lanca, para nao apagar nada na duvida.
export function readOpenSessions(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true })
    .map(String)
    .filter((file) => /(^|\/)local_[^/]*\.json$/.test(file))
    .map((file) => JSON.parse(readFileSync(join(root, file), "utf8")))
    .filter((session) => session.isArchived !== true);
}

// Conversas abertas no T3 Code, de qualquer provider, lidas do banco dele. Quase
// nenhuma e arquivada: encerrar (settle) e o que diz que acabou. Sem o banco nao
// ha T3 nesta maquina; esquema diferente lanca, para nao apagar nada na duvida.
export function readOpenT3Threads(database) {
  if (!existsSync(database)) return [];
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT thread_id AS sessionId, title, json_extract(payload_json, '$.worktreePath') AS worktreePath
         FROM orchestration_v2_projection_threads
         WHERE deleted_at IS NULL AND archived_at IS NULL
           AND json_extract(payload_json, '$.settledOverride') IS NOT 'settled'`,
      )
      .all();
  } finally {
    db.close();
  }
}

export function sessionsUsing(sessions, dir) {
  return sessions
    .filter((session) => [session.cwd, session.worktreePath].some((path) => path && isInside(path, dir)))
    .map((session) => session.title || session.sessionId);
}

// O servico a disparar depois da rodada; undefined quando nao ha o que disparar.
export function unitToStart({ removed, dryRun, unit }) {
  return !dryRun && removed > 0 && unit ? unit : undefined;
}

const run = (command, args, options) => execFileSync(command, args, { encoding: "utf8", ...options });

// Consultas que podem nao ter resposta (sem origin, sem a branch): o erro fica
// em silencio, sem encher o log do timer.
const tryRun = (command, args, options) => {
  try {
    return run(command, args, { stdio: ["ignore", "pipe", "ignore"], ...options });
  } catch {
    return undefined;
  }
};

// Depois do teardown: a worktree ja saiu, entao a branch local esta livre e some
// com o trabalho encerrado. Uma falha aqui nao desfaz a remocao da worktree; so
// fica registrada no log do timer.
export function deleteBranches({ mainRoot, pr, head, siblingBranches, mainBranch, dryRun, log }) {
  const branch = branchToDelete(pr, mainBranch);
  if (!branch) return;

  if (siblingBranches.includes(branch)) {
    log(`branch local ${branch} mantida, ela esta em outra worktree.`);
  } else {
    const localTip = tryRun("git", ["-C", mainRoot, "rev-parse", "--verify", `refs/heads/${branch}`])?.trim();
    if (!pointsTo(localTip, head)) {
      if (localTip) log(`branch local ${branch} mantida, ela aponta para outro commit.`);
    } else {
      log(`${dryRun ? "apagaria" : "apagando"} a branch local ${branch}.`);
      if (!dryRun && tryRun("git", ["-C", mainRoot, "branch", "-D", branch]) === undefined) {
        log(`a branch local ${branch} nao saiu.`);
      }
    }
  }

  const listing = tryRun("git", ["-C", mainRoot, "ls-remote", "--heads", "origin", `refs/heads/${branch}`]) ?? "";
  const remoteTip = listing.trim().split(/\s+/)[0] || undefined;
  if (remoteBranchRemovable({ state: pr.state, tip: remoteTip, head })) {
    log(`${dryRun ? "apagaria" : "apagando"} a branch remota ${branch}.`);
    if (!dryRun && tryRun("git", ["-C", mainRoot, "push", "--quiet", "origin", "--delete", branch]) === undefined) {
      log(`a branch remota ${branch} nao saiu.`);
    }
  } else if (remoteTip && !pointsTo(remoteTip, head)) {
    log(`branch remota ${branch} mantida, ela aponta para outro commit.`);
  } else if (remoteTip && pr.state !== "MERGED") {
    log(`branch remota ${branch} mantida: PR fechada sem merge, os commits so existem nela.`);
  }
}

async function cleanup(worktree, pr, { mainRoot, nested, siblingBranches, mainBranch, dryRun, log }) {
  const dir = worktree.path;
  const markerPath = join(dir, MARKER);
  const handled = existsSync(markerPath) && readFileSync(markerPath, "utf8").trim() === worktree.head;
  const app = findAppProcesses(dir, nested);
  const label = `PR #${pr.number} ${pr.state === "MERGED" ? "com merge" : "fechada"}`;

  if (app.length && handled) {
    log(`${label}: aplicacao religada depois da limpeza; mantida.`);
    return;
  }
  if (app.length) {
    log(`${label}: ${dryRun ? "encerraria" : "encerrando"} a aplicacao (${app.length} processos).`);
    if (!dryRun) await stopAppProcesses(dir, nested);
  }
  if (!dryRun && !handled) {
    mkdirSync(dirname(markerPath), { recursive: true });
    writeFileSync(markerPath, `${worktree.head}\n`);
  }

  // Lido por worktree, logo antes de decidir: um chat pode ter sido aberto agora.
  const sessionsDir = process.env.BRAID_APP_SESSIONS_DIR || join(homedir(), ".config/Claude/claude-code-sessions");
  const t3Database =
    process.env.BRAID_T3_STATE_DB ||
    join(process.env.T3CODE_HOME || join(homedir(), ".t3"), "userdata/statev2.sqlite");
  const processes = listProcesses();
  const spared = selfAndAncestors(processes);
  // Na simulacao a aplicacao continua no ar; ela nao conta como uso da pasta.
  const ignored = new Set(selectAppProcesses(processes, dir, { nested, spared }).map((entry) => entry.pid));
  const blocker = removalBlocker({
    locked: worktree.locked,
    dirty: run("git", ["-C", dir, "status", "--porcelain"]).trim() !== "",
    occupants: processes
      .filter((entry) => belongsTo(entry.cwd, dir, nested) && !spared.has(entry.pid))
      .filter((entry) => !dryRun || !ignored.has(entry.pid))
      .map((entry) => entry.pid),
    openSessions: sessionsUsing([...readOpenSessions(sessionsDir), ...readOpenT3Threads(t3Database)], dir),
  });
  if (blocker) {
    log(`${label}: worktree mantida, ${blocker}.`);
    return;
  }
  log(`${label}: ${dryRun ? "removeria" : "removendo"} a worktree.`);
  if (!dryRun) run("bash", [join(SCRIPT_DIR, "teardown.sh"), dir], { cwd: mainRoot, stdio: "inherit" });
  deleteBranches({ mainRoot, pr, head: worktree.head, siblingBranches, mainBranch, dryRun, log });
  return !dryRun;
}

async function main(args) {
  const unknown = args.filter((arg) => arg !== "--dry-run");
  if (unknown.length) throw new Error(`Argumento desconhecido: ${unknown.join(" ")}`);
  const dryRun = args.includes("--dry-run");

  const worktrees = parseWorktrees(run("git", ["-C", SCRIPT_DIR, "worktree", "list", "--porcelain"]));
  // A primeira da lista e sempre a principal, que nunca entra na limpeza.
  const [principal, ...others] = worktrees;
  const mainBranch = run("git", ["-C", principal.path, "rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const pullRequests = JSON.parse(
    run(
      "gh",
      [
        "pr",
        "list",
        "--state",
        "all",
        "--limit",
        "500",
        "--json",
        "number,state,headRefOid,headRefName,isCrossRepository",
      ],
      { cwd: principal.path },
    ),
  );

  let failures = 0;
  let removed = 0;
  for (const worktree of others) {
    const pr = closedPullRequest(worktree.head, pullRequests);
    if (!pr || !existsSync(worktree.path)) continue;
    const siblings = others.filter((other) => other.path !== worktree.path);
    const nested = siblings.map((other) => other.path).filter((path) => isInside(path, worktree.path));
    const log = (message) => console.log(`[${worktree.path.slice(principal.path.length + 1) || worktree.path}] ${message}`);
    const options = {
      mainRoot: principal.path,
      nested,
      siblingBranches: siblings.map((other) => other.branch).filter(Boolean),
      mainBranch,
      dryRun,
      log,
    };
    try {
      if (await cleanup(worktree, pr, options)) removed += 1;
    } catch (error) {
      failures += 1;
      log(`falhou: ${error.message}`);
    }
  }
  // Antes de olhar as falhas: uma worktree com erro nao anula as removidas.
  const unit = unitToStart({ removed, dryRun, unit: process.env.BRAID_AFTER_REMOVAL_UNIT });
  if (unit) {
    const { dir, request } = stateFiles(principal.path);
    mkdirSync(dir, { recursive: true });
    writeFileSync(request, `${new Date().toISOString()}\n`);
    // --no-block: o build passa do tempo limite desta rodada.
    run("systemctl", ["--user", "start", "--no-block", unit]);
    console.log(`${removed} worktree(s) removida(s): ${unit} disparado.`);
  }
  if (failures) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
