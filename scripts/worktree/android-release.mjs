// Gera e publica uma versao nova do Android a partir da origin/main. Roda no
// servico braid-android-release, que o pr-cleanup.mjs dispara quando remove
// alguma worktree. So gera se o app mudou desde o ultimo APK automatico.
//
// Compila num clone proprio, fora do repo: nao toca na principal, e uma worktree
// aqui exigiria o provisionamento completo e entraria na propria limpeza.
//
// Uso: node scripts/worktree/android-release.mjs [--check | --no-drive | --request]
//   --check     so diz se geraria uma versao, e por que
//   --no-drive  gera mesmo sem mudanca, nao envia ao Drive nem marca como publicado
//   --request   so enfileira o pedido para o servico (acao do T3 Code no settle);
//               sem o servico instalado, publica aqui mesmo

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const APP_PATHS = ["apps/mobile", "packages/contracts", "packages/theme", "packages/timeline"];

const run = (command, args, options) => execFileSync(command, args, { encoding: "utf8", ...options });
const git = (dir, ...args) => run("git", ["-C", dir, ...args]).trim();

// Estado fora de qualquer pasta de trabalho: o commit do ultimo APK publicado e
// o pedido deixado pela limpeza.
export function stateFiles(repo) {
  const dir = join(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"), "braid-android-release");
  return { dir, published: join(dir, "publicado"), request: join(dir, "pedido") };
}

const readIfExists = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim() : "");

export const RELEASE_UNIT = "braid-android-release.service";

// Um settle do T3 Code e o fim da conversa e, na maioria das vezes, o merge da
// PR: o mesmo momento em que o timer publica. Aqui so enfileiramos o pedido, que
// o servico atende ao terminar a rodada; sem o servico instalado nesta maquina,
// quem chamou publica na hora. Devolve de quem ficou o pedido.
export function requestRelease(repo, start = startUnit) {
  const { dir, request } = stateFiles(repo);
  mkdirSync(dir, { recursive: true });
  writeFileSync(request, `${new Date().toISOString()}\n`);
  try {
    start();
    return "servico";
  } catch {
    return "aqui";
  }
}

const startUnit = () => run("systemctl", ["--user", "start", "--no-block", RELEASE_UNIT], { stdio: "ignore" });

// Por que gerar uma versao de `target`; undefined quando o APK publicado ja o cobre.
export function releaseReason(clone, published, target) {
  if (!published) return "ainda nao ha APK automatico publicado";
  try {
    run("git", ["-C", clone, "cat-file", "-e", `${published}^{commit}`], { stdio: "ignore" });
  } catch {
    return `o commit do ultimo APK (${published.slice(0, 9)}) nao existe mais`;
  }
  const changed = git(clone, "diff", "--name-only", published, target, "--", ...APP_PATHS).split("\n").filter(Boolean);
  return changed.length ? `o app mudou desde ${published.slice(0, 9)} (${changed.length} arquivos)` : undefined;
}

export function syncClone(clone, url) {
  if (!existsSync(clone)) {
    mkdirSync(dirname(clone), { recursive: true });
    run("git", ["clone", "--quiet", "--no-checkout", url, clone], { stdio: "inherit" });
  }
  // O checkout abaixo descarta mudancas: so num clone que e deste script.
  if (!existsSync(join(clone, ".git")) || git(clone, "remote", "get-url", "origin") !== url) {
    throw new Error(`${clone} nao e o clone deste script; apague a pasta e rode de novo.`);
  }
  git(clone, "fetch", "--quiet", "origin", "main");
  git(clone, "checkout", "--quiet", "--force", "--detach", "FETCH_HEAD");
  return git(clone, "rev-parse", "HEAD");
}

function build(clone, mainRoot, { drive }) {
  const env = {
    ...process.env,
    CI: "true",
    // O daemon do Gradle sobraria no servico depois do build.
    GRADLE_OPTS: "-Dorg.gradle.daemon=false",
    ANDROID_HOME: process.env.ANDROID_HOME || join(homedir(), "Android/Sdk"),
    // Assinatura e URLs de producao ficam so na principal, fora do git.
    BRAID_MOBILE_RELEASE_ENV:
      process.env.BRAID_MOBILE_RELEASE_ENV || join(mainRoot, "apps/mobile/.secrets/release.env"),
  };
  const options = { cwd: clone, env, stdio: "inherit" };
  // O release.sh nunca limpa dist/mobile; aqui basta o APK desta rodada.
  rmSync(join(clone, "dist/mobile"), { recursive: true, force: true });
  run("pnpm", ["install", "--frozen-lockfile"], options);
  run("bash", ["scripts/mobile/release.sh", ...(drive ? ["--drive"] : [])], options);
}

function main(args) {
  const unknown = args.filter((arg) => !["--check", "--no-drive", "--request"].includes(arg));
  if (unknown.length) throw new Error(`Argumento desconhecido: ${unknown.join(" ")}`);
  // BRAID_MAIN_ROOT: o pipeline local roda este script de dentro do clone dele, que nao e uma worktree.
  const mainRoot =
    process.env.BRAID_MAIN_ROOT || git(SCRIPT_DIR, "worktree", "list", "--porcelain").split("\n")[0].slice("worktree ".length);

  if (args.includes("--request")) {
    if (requestRelease(mainRoot) === "servico") {
      console.log(`Pedido de publicacao anotado; o servico ${RELEASE_UNIT} atende.`);
      return;
    }
    console.log("Servico de publicacao nao instalado; publicando aqui mesmo.");
  }
  publish({ mainRoot, check: args.includes("--check"), drive: !args.includes("--no-drive") });
}

function publish({ mainRoot, check, drive }) {
  const url = git(mainRoot, "remote", "get-url", "origin");
  const clone =
    process.env.BRAID_ANDROID_RELEASE_DIR ||
    join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "braid/android-release");
  const files = stateFiles(mainRoot);

  // Um pedido que chega durante o build nao dispara outra execucao do servico:
  // o laco o atende ao terminar.
  do {
    if (!check && drive) rmSync(files.request, { force: true });
    const target = syncClone(clone, url);
    const reason = releaseReason(clone, readIfExists(files.published), target);
    console.log(`origin/main ${target.slice(0, 9)}: ${reason ?? "o app nao mudou desde o ultimo APK; nada a gerar"}.`);
    if (check || (!reason && drive)) continue;
    build(clone, mainRoot, { drive });
    if (!drive) {
      console.log(`APK gerado em ${join(clone, "dist/mobile")}; nada foi enviado nem marcado como publicado.`);
      continue;
    }
    mkdirSync(files.dir, { recursive: true });
    writeFileSync(files.published, `${target}\n`);
    console.log(`Versao publicada a partir de ${target.slice(0, 9)}.`);
  } while (!check && drive && existsSync(files.request));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
