// A bateria de entrega: roda tudo o que o repositorio sabe testar sobre o conteudo desta pasta e, passando, grava o
// comprovante que o `git push` exige (pre-push.mjs). Nenhum trabalho sai daqui sem ela, por menor que seja.
// Regras e uso: docs/runbook/bateria-e-fila.md e ADR 0088.
//
// Uso (por `pnpm gate`; veja run.sh, que trava duas baterias na mesma worktree):
//   --check   so responde se este conteudo ja passou (codigo de saida 0 ou 1)
//   --fresh   ignora o que ja passou e roda tudo de novo
//
// Interrompida, a proxima chamada retoma do que faltava, desde que nenhum arquivo tenha mudado.
// Variavel: BRAID_GATE_WORKERS (workers do vitest; padrao 4).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withE2eTrace } from "../pipeline/e2e-trace.mjs";
import { runGroup } from "../pipeline/run.mjs";
import { batteryGroups, canTestDesktop, touchesDesktop } from "./battery.mjs";
import { installHook } from "./install-hook.mjs";
import { pruneReceipts, receiptFor, uncommitted, workingTree } from "./receipts.mjs";

// O build alimenta a integracao e o e2e pelos `dist/`, que nao entram na arvore: roda sempre (o cache do turbo o encurta).
const ALWAYS_RUN = new Set(["build"]);

const elapsed = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}min${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`);

const tail = (file, lines = 60) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(-lines).join("\n") : "(sem log)");

/**
 * Roda os grupos em ordem, pulando a etapa que ja passou nesta mesma arvore. Devolve `null` se tudo passou, ou o motivo.
 * `currentTree` diz a arvore de agora: arquivo que muda no meio invalida o que ja rodou.
 */
export async function runBattery({ groups, receipt, tree, currentTree, context, run = runGroup, now = Date.now }) {
  for (const group of groups) {
    const pending = group.filter((step) => ALWAYS_RUN.has(step.name) || !receipt.step(step.name));
    const reused = group.filter((step) => !pending.includes(step)).map((step) => step.name);
    if (reused.length) console.log(`  ja passou neste conteudo: ${reused.join(", ")}`);
    if (!pending.length) continue;
    console.log(`> ${pending.map((step) => step.name).join(", ")}`);
    const results = await run(pending, context);
    for (const result of results) if (result.ok) receipt.passStep(result.name, { ms: result.ms, finishedAt: new Date(now()).toISOString() });
    if (context.interrupt?.aborted) return { reason: "interrupted" };
    const failed = results.find((result) => !result.ok && !result.aborted) ?? results.find((result) => !result.ok);
    if (failed) return { reason: "failed", step: failed };
    if (currentTree() !== tree) return { reason: "changed" };
  }
  return null;
}

async function main(args) {
  const unknown = args.find((arg) => !["--check", "--fresh"].includes(arg));
  if (unknown) throw new Error(`Argumento desconhecido: ${unknown}`);
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const tree = workingTree(root);
  const receipt = receiptFor(root, tree);
  const done = receipt.complete();

  if (args.includes("--check")) {
    console.log(done ? `Este conteudo passou na bateria em ${done.finishedAt}.` : "Este conteudo ainda nao passou na bateria. Rode: pnpm gate");
    return done ? 0 : 1;
  }

  const hook = installHook(root);
  if (hook.problem) console.error(`Aviso: ${hook.problem}`);
  if (done && !args.includes("--fresh")) {
    console.log(`Este conteudo ja passou na bateria em ${done.finishedAt}. Nada a rodar (--fresh roda de novo).`);
    return 0;
  }

  const desktop = canTestDesktop();
  if (!desktop && touchesDesktop(root)) {
    console.error("A branch mexe em apps/desktop e aqui nao ha como testa-lo: falta o Docker, ou CMake e Qt 6 (apps/desktop/bin/setup-mint os instala no Linux Mint 22).");
    return 1;
  }

  if (args.includes("--fresh")) receipt.reset();
  pruneReceipts(root);
  receipt.prepare();
  console.log(`Bateria da arvore ${tree.slice(0, 12)}. Logs: ${receipt.logs}`);
  if (!desktop) console.log("  desktop: fora desta rodada (sem Docker nem CMake e Qt 6 nesta maquina, e a branch nao mexe nele)");

  const interruption = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => interruption.abort());
  // Encerrar so o `pnpm gate` (o agente que desiste da tarefa) nao traz sinal ate aqui: o pai muda, e a bateria para junto.
  const parent = process.ppid;
  setInterval(() => process.ppid !== parent && interruption.abort(), 1000).unref();

  const androidHome = process.env.ANDROID_HOME ?? join(homedir(), "Android/Sdk");
  const context = {
    cwd: root,
    env: { ...process.env, CI: "true", ANDROID_HOME: androidHome },
    logDir: receipt.logs,
    interrupt: interruption.signal,
  };
  const workers = Number(process.env.BRAID_GATE_WORKERS) || 4;
  const groups = batteryGroups({ workers, desktop }).map((steps) => steps.map((step) => withE2eTrace(step, receipt.logs)));

  const started = Date.now();
  const problem = await runBattery({ groups, receipt, tree, currentTree: () => workingTree(root), context });
  const took = elapsed(Date.now() - started);

  if (problem?.reason === "interrupted") {
    console.error(`\nBateria interrompida depois de ${took}. Rode \`pnpm gate\` de novo: ela retoma do que faltava.`);
    return 130;
  }
  if (problem?.reason === "failed") {
    const { step } = problem;
    console.error(`\nA etapa ${step.name} falhou (${step.log}). Fim do log:\n${tail(step.log)}\n\nCorrija e rode \`pnpm gate\` de novo.`);
    return 1;
  }
  if (problem?.reason === "changed") {
    console.error(
      `\nOs arquivos mudaram durante a bateria, entao o que passou nao vale para o que esta na pasta. Pode ter sido uma edicao, ou` +
        ` uma etapa que regrava arquivo do git (as fixtures do mobile). Fora do ultimo commit agora:\n  ${uncommitted(root).join("\n  ") || "(nada)"}\nConfira e rode \`pnpm gate\` de novo.`,
    );
    return 1;
  }

  receipt.pass({ finishedAt: new Date().toISOString(), ms: Date.now() - started, steps: groups.flat().map((step) => step.name), desktop });
  console.log(`\nBateria completa em ${took}: ${groups.flat().length} etapas passaram.`);
  const pending = uncommitted(root);
  if (pending.length) console.log(`Commite tudo o que esta na pasta (${pending.length} arquivo(s)) antes do push: o comprovante vale so para este conteudo.`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
