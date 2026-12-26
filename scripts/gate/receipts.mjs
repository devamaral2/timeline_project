// O comprovante da bateria: a prova de que um conteudo exato do repositorio passou em tudo. A chave e o hash da arvore
// do git (o conteudo de todos os arquivos), nao o commit: rodar antes de commitar vale para o commit que sair dali, e
// refazer a mensagem ou o commit nao invalida nada. Qualquer byte diferente e outra arvore, sem comprovante.
//
// Mora em <git-common-dir>/braid-gate/<arvore>/ (fora do git, comum a todas as worktrees): `passou.json` quando a bateria
// inteira passou, `etapas/<nome>.json` para retomar uma bateria interrompida, e os logs.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const KEEP_DAYS = 7;

const git = (root, args, env) =>
  execFileSync("git", ["-C", root, ...args], { encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();

/**
 * O hash da arvore que um commit de tudo o que esta na pasta teria (inclusive arquivo novo ainda fora do git; ignorado nao
 * entra). O indice e os objetos vao para uma pasta temporaria: o `git add` do usuario e o .git ficam como estavam.
 */
export function workingTree(root) {
  const temporary = mkdtempSync(join(tmpdir(), "braid-gate-"));
  try {
    const index = join(temporary, "index");
    const current = resolve(root, git(root, ["rev-parse", "--git-path", "index"]));
    if (existsSync(current)) copyFileSync(current, index);
    const objects = join(temporary, "objects");
    mkdirSync(objects);
    const env = {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(root, git(root, ["rev-parse", "--git-path", "objects"])),
    };
    git(root, ["add", "--all", "--", ":/"], env);
    return git(root, ["write-tree"], env);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export const commitTree = (root, commit) => git(root, ["rev-parse", "--verify", `${commit}^{tree}`]);

/** O que mudou na pasta em relacao ao ultimo commit, para explicar uma arvore que nao bate. */
export const uncommitted = (root) => git(root, ["status", "--short"]).split("\n").filter(Boolean);

export const receiptsRoot = (root) => join(resolve(root, git(root, ["rev-parse", "--git-common-dir"])), "braid-gate");

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// Escreve ao lado e renomeia: um comprovante pela metade seria lido como ausente, nunca como valido.
function writeJson(file, value) {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export function receiptFor(root, tree) {
  const dir = join(receiptsRoot(root), tree);
  const steps = join(dir, "etapas");
  const complete = join(dir, "passou.json");
  return {
    dir,
    logs: join(dir, "logs"),
    prepare() {
      mkdirSync(steps, { recursive: true });
      mkdirSync(join(dir, "logs"), { recursive: true });
    },
    reset: () => rmSync(dir, { recursive: true, force: true }),
    step: (name) => readJson(join(steps, `${name}.json`)),
    passStep: (name, details) => writeJson(join(steps, `${name}.json`), details),
    complete: () => readJson(complete),
    pass: (details) => writeJson(complete, { tree, ...details }),
  };
}

/** Apaga os comprovantes velhos (os logs e os rastros do e2e ocupam espaco). */
export function pruneReceipts(root, now = Date.now()) {
  const base = receiptsRoot(root);
  if (!existsSync(base)) return;
  for (const name of readdirSync(base)) {
    const dir = join(base, name);
    if (now - statSync(dir).mtimeMs > KEEP_DAYS * 24 * 60 * 60 * 1000) rmSync(dir, { recursive: true, force: true });
  }
}
