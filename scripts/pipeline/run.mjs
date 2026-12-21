// Pipeline local: testa a origin/main nesta maquina e, passando, publica o app e faz o deploy na VPS.
// Substitui, quando for ligado, o CI e o deploy do GitHub Actions (docs/runbook/pipeline-local.md).
//
// Uso (por `pnpm pipeline` ou pelo servico braid-pipeline; veja run.sh, que trava execucoes simultaneas):
//   --if-changed   so roda se a origin/main nao e o commit ja implantado nem o que ja falhou
//   --sha <sha>    em vez da ponta da origin/main (precisa estar nela)
//   --dry-run      mostra o plano e o comando de deploy, sem rodar nada
//   --gate-only    roda so os testes: nao publica o app nem faz o deploy
//   --no-deploy    publica o app mas nao faz o deploy
//   --no-app       faz o deploy mas nao publica o APK nem compila a extensao
//
// Ordem: biome + typecheck + testes do mobile (se o mobile mudou) -> unit + build -> integracao -> e2e.
// Qualquer falha ai para tudo. Passando, o deploy na VPS e a publicacao do APK no Drive rodam juntos; a
// extensao e compilada se mudou. Falha na publicacao do APK ou da extensao e aviso: nao desfaz o deploy.
//
// Variaveis: BRAID_DEPLOY_HOST (padrao braid-deploy, um Host do ~/.ssh/config que entra como gha-deploy), BRAID_PIPELINE_DIR (clone de
// trabalho), BRAID_PIPELINE_WORKERS (workers do vitest, padrao 4).
//
// Relato: numa execucao que implanta, o andamento sobe para o Braid (report.mjs) quando ha DEPLOY_REPORT_DEVICE_KEY, lida de
// `pipeline_prod` com o par PIPELINE_OP_… (ou dada no ambiente com DEPLOY_REPORT_API_URL, num teste). Nunca muda o resultado.
// SIGTERM/SIGINT relatam a execucao como `interrupted` antes de sair (reportInterruptions): o primeiro sinal tambem cancela
// o trabalho (as etapas em andamento recebem SIGTERM e nenhuma etapa nova inicia) e o segundo sai na hora.

import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateFiles as androidState, releaseReason, syncClone } from "../worktree/android-release.mjs";
import { withE2eTrace } from "./e2e-trace.mjs";
import { deployCommand, GATE_GROUP_TITLES, gateGroups, planFor } from "./plan.mjs";
import { accessTokens, createDeployReporter, reportsRun, resolveReportTarget, triggerOf, withoutReportSecrets } from "./report.mjs";
import { createRunState } from "./run-state.mjs";
import { startPanel } from "./viewer-launch.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const readIfExists = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim() : "");
const seconds = (ms) => `${(ms / 1000).toFixed(0)}s`;

export function parseArgs(args) {
  const options = { ifChanged: false, dryRun: false, gateOnly: false, noDeploy: false, noApp: false, sha: "" };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--if-changed") options.ifChanged = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--gate-only") options.gateOnly = true;
    else if (arg === "--no-deploy") options.noDeploy = true;
    else if (arg === "--no-app") options.noApp = true;
    else if (arg === "--sha") options.sha = args[++i] ?? "";
    else throw new Error(`Argumento desconhecido: ${arg}`);
  }
  if (options.sha && !/^[0-9a-f]{40}$/.test(options.sha)) throw new Error("--sha pede o commit inteiro (40 caracteres).");
  return options;
}

// Estado fora de qualquer pasta de trabalho, ao lado do que o android-release ja guarda.
function stateOf(repo) {
  const dir = join(androidState(repo).dir, "..", "braid-pipeline");
  return {
    dir,
    deployed: join(dir, "implantado"),
    failed: join(dir, "falhou"),
    extension: join(dir, "extensao"),
    logs: join(dir, "logs"),
  };
}

/**
 * Roda um comando num grupo de processo proprio, com a saida num arquivo. Matar o grupo mata os workers do
 * vitest e do gradle junto; so o pnpm morreria com um kill simples e eles ficariam adotados pelo systemd.
 */
export function runStep(step, { cwd, env, logDir, signal: groupSignal, reporter, interrupt }) {
  const started = Date.now();
  // A interrupcao (SIGTERM/SIGINT) cancela o grupo como a falha de uma etapa irma, e nenhuma etapa nova inicia depois dela.
  const signal = interrupt && groupSignal ? AbortSignal.any([groupSignal, interrupt]) : (groupSignal ?? interrupt);
  if (interrupt?.aborted) {
    return Promise.resolve({ name: step.name, ok: false, code: 130, ms: 0, log: join(logDir, `${step.name}.log`), aborted: true, reason: "interrompida" });
  }
  reporter?.stepStarted(step.name);
  const log = join(logDir, `${step.name}.log`);
  return new Promise((resolve) => {
    const out = createWriteStream(log);
    const child = spawn(step.command, step.args, { cwd, env: { ...env, ...step.env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    const kill = () => {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}
    };
    signal?.addEventListener("abort", kill, { once: true });
    // Falha ao lancar o comando emite `error` e depois `close`: so a primeira chamada finaliza a etapa.
    out.on("error", () => {});
    let finished = false;
    const finish = (code, reason) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener("abort", kill);
      // O que a etapa diz da propria falha (onde esta o rastro do e2e) entra no log, que o painel mostra.
      if (code !== 0 && !signal?.aborted && step.afterFailure) {
        try {
          out.write(step.afterFailure());
        } catch {}
      }
      // So resolve depois que o rodape chegou ao arquivo: quem le o log logo apos a etapa ver o rastro.
      out.end(() => {
        reporter?.stepFinished(step.name, { ok: code === 0, aborted: Boolean(signal?.aborted) });
        resolve({ name: step.name, ok: code === 0, code, ms: Date.now() - started, log, aborted: signal?.aborted, reason });
      });
    };
    child.on("error", (error) => finish(127, error.message));
    child.on("close", (code) => finish(code ?? 1));
  });
}

// Roda as etapas do grupo juntas; na primeira falha derruba as demais.
export async function runGroup(steps, context) {
  const controller = new AbortController();
  const results = await Promise.all(
    steps.map(async (step) => {
      const result = await runStep(step, { ...context, signal: controller.signal });
      if (!result.ok) controller.abort();
      return result;
    }),
  );
  for (const result of results) {
    const mark = result.ok ? "ok    " : result.aborted ? "parada" : "FALHOU";
    console.log(`  ${mark} ${result.name} (${seconds(result.ms)})`);
  }
  return results;
}

function tail(file, lines = 40) {
  try {
    return readFileSync(file, "utf8").split("\n").slice(-lines).join("\n");
  } catch {
    return "(sem log)";
  }
}

/** O pipeline foi interrompido por SIGTERM/SIGINT: `main` para sem marcar falha nem sucesso; quem sai e o ouvinte do sinal. */
export class PipelineInterrupted extends Error {
  constructor() {
    super("pipeline interrompido");
    this.name = "PipelineInterrupted";
  }
}

const stopIfInterrupted = (interrupt) => {
  if (interrupt?.aborted) throw new PipelineInterrupted();
};

export async function gate(plan, context, workers) {
  for (const group of gateGroups(plan, { workers, scriptsDir: SCRIPT_DIR }).map((steps) => steps.map((step) => withE2eTrace(step, context.logDir)))) {
    stopIfInterrupted(context.interrupt);
    const results = await runGroup(group, context);
    stopIfInterrupted(context.interrupt);
    const failed = results.find((result) => !result.ok && !result.aborted);
    if (failed) {
      console.error(`\nEtapa ${failed.name} falhou (${failed.log}). Fim do log:\n${tail(failed.log)}`);
      return false;
    }
  }
  return true;
}

async function buildExtension(clone, mainRoot, state, sha, context) {
  // A etapa so conta como passada depois da copia: o runStep a marcaria ao fim do build, antes do cpSync.
  const { reporter, ...runContext } = context;
  if (context.interrupt?.aborted) throw new Error("interrompida");
  reporter?.stepStarted("extensao");
  try {
    const build = await runStep(
      { name: "extensao", command: "pnpm", args: ["--filter", "@repo/extension", "run", "build"] },
      runContext,
    );
    if (!build.ok) throw new Error(`o build da extensao falhou (${build.log})`);
    const built = join(clone, "apps/extension/dist");
    // O Chrome do dia a dia carrega `apps/extension/dist` da principal (README da extensao); so se a pasta ja existe.
    const target = join(mainRoot, "apps/extension/dist");
    if (existsSync(target)) {
      cpSync(built, target, { recursive: true, force: true });
      console.log(`Extensao compilada em ${target}. Recarregue-a em chrome://extensions para valer.`);
    } else {
      console.log(`Extensao compilada em ${built}; ${target} nao existe, entao nada foi copiado.`);
    }
    mkdirSync(state.dir, { recursive: true });
    writeFileSync(state.extension, `${sha}\n`);
    reporter?.stepFinished("extensao", { ok: true });
  } catch (error) {
    reporter?.stepFinished("extensao", { ok: false, note: error.message });
    throw error;
  }
}

function publishApp(clone, mainRoot, target, reporter, env, interrupt) {
  // O android-release decide sozinho se o app mudou desde o ultimo APK publicado e compila no clone dele.
  const files = androidState(mainRoot);
  const reason = releaseReason(clone, readIfExists(files.published), target);
  if (!reason) {
    console.log("App: nada novo desde o ultimo APK publicado.");
    reporter?.stepSkipped("apk-drive", "nada novo desde o último APK publicado");
    return Promise.resolve({ ok: true, skipped: true });
  }
  console.log(`App: publicando no Drive (${reason}).`);
  return runStep(
    { name: "apk-drive", command: "node", args: [join(SCRIPT_DIR, "../worktree/android-release.mjs")] },
    { cwd: mainRoot, env, logDir: join(stateOf(mainRoot).logs, target), reporter, interrupt },
  );
}

// A execucao em andamento, para o tratamento de erro do fim do arquivo fechar o estado dela e esvaziar o relato.
let activeRun = null;
let activeReport = null;
// O carregador do 1Password estourou o prazo e pode ter deixado algo pendurado: o processo precisa sair por conta propria.
let reportLingering = false;

const INTERRUPT_SIGNALS = ["SIGTERM", "SIGINT"];
// O primeiro sinal aborta isto: as etapas em andamento recebem SIGTERM e `runStep`/`gate`/`main` nao iniciam nada novo.
const interruption = new AbortController();
// O esvaziamento do relato num sinal e curto: cabe no `TimeoutStopSec` do servico (install.sh), que o systemd honra antes do SIGKILL.
// O relato que nao terminar aqui fica para a varredura da API, que fecha a execucao como interrompida em 10 minutos.
export const INTERRUPT_DRAIN_MS = 30_000;

/**
 * SIGTERM e SIGINT (o `systemctl stop`, o desligamento, o Ctrl-C) fecham a execucao como `interrupted`: o estado ganha o
 * fim, o trabalho e cancelado (`interrupt`: etapas em andamento recebem SIGTERM, nenhuma etapa nova inicia), o relator
 * esvazia o que falta (ate `INTERRUPT_DRAIN_MS`) e so entao o processo sai com o proprio sinal, como sairia sem o ouvinte. Um segundo sinal durante a espera sai na hora; sem execucao em andamento, sai direto. Nada aqui
 * lanca nem segura a saida: um estado ou relator que quebra so deixa o relato por fazer. `run`, `report` e `die` existem
 * para o teste trocar o processo e a execucao; o ouvinte so e ligado pelo `main`.
 */
export function reportInterruptions({
  proc = process,
  run = () => activeRun,
  report = () => activeReport,
  interrupt = () => interruption.abort(),
  die,
} = {}) {
  const leave = (signal) => {
    for (const each of INTERRUPT_SIGNALS) proc.removeListener(each, listeners[each]);
    // Sem ouvinte, o sinal volta a ter o efeito padrao: o processo sai por ele, com o codigo de sinal de sempre.
    (die ?? ((again) => process.kill(process.pid, again)))(signal);
  };
  let interrupting = false;
  const listeners = Object.fromEntries(
    INTERRUPT_SIGNALS.map((signal) => [
      signal,
      async () => {
        if (interrupting) return leave(signal);
        interrupting = true;
        try {
          run()?.finish("interrupted", `O pipeline foi interrompido (${signal}).`);
        } catch {}
        // Depois de fechar o estado (o filho que morre nao reescreve etapa) e antes de esvaziar: o trabalho para ja.
        try {
          interrupt();
        } catch {}
        try {
          await report()?.drain({ timeoutMs: INTERRUPT_DRAIN_MS });
        } catch {}
        leave(signal);
      },
    ]),
  );
  for (const signal of INTERRUPT_SIGNALS) proc.on(signal, listeners[signal]);
}

function commitMessage(clone, sha) {
  try {
    return git(clone, "log", "-1", "--format=%s", sha);
  } catch {
    return "";
  }
}

// Os grupos e etapas da execucao, todos conhecidos de antemao: o painel mostra o que falta como "aguardando".
export function runGroups(plan, options, { workers, scriptsDir = SCRIPT_DIR }) {
  const publish = [];
  if (!options.gateOnly) {
    if (!options.noDeploy) publish.push({ name: "deploy" });
    if (!options.noApp) {
      publish.push({ name: "apk-drive", soft: true });
      if (plan.extension) publish.push({ name: "extensao", soft: true });
    }
  }
  return [
    { id: "setup", title: "Preparação", steps: [{ name: "install" }] },
    ...gateGroups(plan, { workers, scriptsDir }).map((group, index) => ({
      id: `gate-${index + 1}`,
      title: GATE_GROUP_TITLES[index] ?? `Grupo ${index + 1}`,
      steps: group.map((step) => ({ name: step.name })),
    })),
    ...(publish.length ? [{ id: "publish", title: "Publicação e deploy", steps: publish }] : []),
  ];
}

/**
 * O relator da execucao (report.mjs), ou `null` quando ela nao implanta. Cada execucao tem identidade propria (dois
 * deploys do mesmo commit sao duas tarefas). O destino resolve em segundo plano (o 1Password pode demorar) e o relator
 * espera por ele sem segurar o pipeline; `logDir` e onde as etapas escrevem o log que ele sobe. `target` so existe para
 * o teste trocar o destino por uma API falsa.
 */
export function startDeployReport(options, logDir, { target } = {}) {
  if (!reportsRun(options)) return null;
  return createDeployReporter({
    target:
      target ??
      resolveReportTarget({
        onLingering: () => {
          reportLingering = true;
        },
      }),
    runId: randomUUID(),
    trigger: triggerOf(options),
    secrets: accessTokens(process.env),
    logDir,
  });
}

async function main(args) {
  const options = parseArgs(args);
  // O servico roda o script do clone proprio, que nao e uma worktree: a principal vem do BRAID_MAIN_ROOT.
  const mainRoot =
    process.env.BRAID_MAIN_ROOT || git(SCRIPT_DIR, "worktree", "list", "--porcelain").split("\n")[0].slice("worktree ".length);
  const url = git(mainRoot, "remote", "get-url", "origin");
  const clone =
    process.env.BRAID_PIPELINE_DIR || join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "braid/pipeline");
  const host = process.env.BRAID_DEPLOY_HOST || "braid-deploy";
  const workers = Number(process.env.BRAID_PIPELINE_WORKERS || 4);
  const state = stateOf(mainRoot);

  const head = syncClone(clone, url);
  const target = options.sha || head;
  if (target !== head) git(clone, "checkout", "--quiet", "--force", "--detach", target);
  const deployed = readIfExists(state.deployed);

  if (options.ifChanged && (target === deployed || target === readIfExists(state.failed))) return;

  let files = null;
  if (deployed) {
    try {
      git(clone, "cat-file", "-e", `${deployed}^{commit}`);
      files = git(clone, "diff", "--name-only", deployed, target).split("\n").filter(Boolean);
    } catch {}
  }
  const plan = planFor({ files });
  console.log(`origin/main ${target.slice(0, 9)} (${plan.why}).`);
  console.log(`  testes do mobile: ${plan.mobileTests ? "sim" : "nao"}; extensao: ${plan.extension ? "compila" : "sem mudanca"}`);
  const deploy = deployCommand({ host, sha: target });

  if (options.dryRun) {
    for (const [index, group] of gateGroups(plan, { workers, scriptsDir: SCRIPT_DIR }).entries()) {
      console.log(`  grupo ${index + 1}: ${group.map((step) => `${step.command} ${step.args.join(" ")}`).join("  ||  ")}`);
    }
    console.log(`  deploy: ${deploy.command} ${deploy.args.join(" ")}`);
    return;
  }

  const logDir = join(state.logs, target);
  rmSync(logDir, { recursive: true, force: true });
  mkdirSync(logDir, { recursive: true });
  // As etapas nao veem o 1Password nem a chave do relato: so o relator (report.mjs) as usa.
  const stepEnv = withoutReportSecrets(process.env);
  const env = {
    ...stepEnv,
    CI: "true",
    VITE_CJS_IGNORE_WARNING: "true",
    // O gradle dos testes do mobile: sem daemon sobrando depois, e o SDK onde o android-release o procura.
    GRADLE_OPTS: "-Dorg.gradle.daemon=false",
    ANDROID_HOME: process.env.ANDROID_HOME || join(homedir(), "Android/Sdk"),
  };

  // O relato ao Braid so liga aqui: depois do retorno do --dry-run e do --if-changed, e so em execucao que implanta.
  const deployReport = startDeployReport(options, logDir);
  activeReport = deployReport;

  // O estado da execucao que o painel local le (viewer.mjs). Tudo o que ele mostra sai daqui e dos logs.
  const reporter = createRunState({
    dir: logDir,
    sha: target,
    message: commitMessage(clone, target),
    groups: runGroups(plan, options, { workers }),
    onChange: deployReport?.observe,
  });
  activeRun = reporter;
  // Sem await: subir o painel pode levar alguns segundos e nao pode atrasar o pipeline (o endereco sai no log quando ele sobe).
  startPanel({ stateDir: state.dir }).catch(() => {});
  const interrupt = interruption.signal;
  const context = { cwd: clone, env, logDir, reporter, interrupt };

  console.log("\nInstalando dependencias");
  const install = await runStep({ name: "install", command: "pnpm", args: ["install", "--frozen-lockfile"] }, context);
  stopIfInterrupted(interrupt);
  if (!install.ok) {
    reporter.finish("failed", "A instalação das dependências falhou.");
    throw new Error(`pnpm install falhou (${install.log}). Fim do log:\n${tail(install.log)}`);
  }
  console.log("\nTestes");
  if (!(await gate(plan, context, workers))) {
    mkdirSync(state.dir, { recursive: true });
    writeFileSync(state.failed, `${target}\n`);
    console.error("\nOs testes falharam: nada foi publicado nem implantado.");
    reporter.finish("failed", "Os testes falharam: nada foi publicado nem implantado.");
    await deployReport?.drain();
    process.exit(1);
  }
  if (options.gateOnly) {
    reporter.finish("passed", "Testes passaram (--gate-only: nada publicado).");
    return console.log("\nTestes passaram (--gate-only: nada publicado).");
  }

  stopIfInterrupted(interrupt);
  console.log("\nPublicacao e deploy");
  const jobs = [];
  if (!options.noDeploy) {
    jobs.push(
      runStep({ name: "deploy", ...deploy }, { cwd: clone, env: stepEnv, logDir, reporter, interrupt }).then((result) => ({ ...result, critical: true })),
    );
  }
  if (!options.noApp) jobs.push(publishApp(clone, mainRoot, target, reporter, stepEnv, interrupt).then((result) => ({ ...result, name: "apk-drive" })));
  if (plan.extension && !options.noApp) {
    jobs.push(
      buildExtension(clone, mainRoot, state, target, context)
        .then(() => ({ name: "extensao", ok: true }))
        .catch((error) => ({ name: "extensao", ok: false, reason: error.message })),
    );
  }
  const results = await Promise.all(jobs);
  for (const result of results) {
    console.log(`  ${result.ok ? "ok    " : result.critical ? "FALHOU" : "aviso "} ${result.name}${result.skipped ? " (nada novo)" : ""}`);
    if (!result.ok) console.error(result.log ? tail(result.log, 25) : result.reason);
  }
  const deployResult = results.find((result) => result.name === "deploy");
  // O deploy que terminou bem e fato e fica registrado; interrompido no meio, nao ha resultado a marcar.
  if (!deployResult?.ok) stopIfInterrupted(interrupt);
  if (deployResult?.ok) {
    mkdirSync(state.dir, { recursive: true });
    writeFileSync(state.deployed, `${target}\n`);
    rmSync(state.failed, { force: true });
    console.log(`\nImplantado: ${target.slice(0, 9)}.`);
    reporter.finish("passed", `Implantado: ${target.slice(0, 9)}.`);
  } else if (!deployResult) {
    reporter.finish("passed", "Publicação concluída (--no-deploy: nada implantado).");
  } else {
    reporter.finish("failed", "O deploy falhou.");
  }
  // O relato termina de subir (ate o prazo) antes de qualquer saida, inclusive a do `process.exit(1)` da falha.
  await deployReport?.drain();
  if (deployResult && !deployResult.ok) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  reportInterruptions();
  main(process.argv.slice(2))
    .then(() => {
      if (reportLingering) process.exit(process.exitCode ?? 0);
    })
    .catch(async (error) => {
      // Interrompido: o ouvinte do sinal esvazia o relato e sai pelo proprio sinal; aqui so se deixa de agir.
      if (error instanceof PipelineInterrupted) return;
      activeRun?.finish("failed", error.message.split("\n")[0]);
      console.error(error.message);
      await activeReport?.drain();
      process.exit(1);
    });
}
