// Instala o `pre-push` que exige o comprovante da bateria (pre-push.sh) na pasta de hooks do clone, que e uma so para todas
// as worktrees. Idempotente: roda no provisionamento da worktree e a cada `pnpm gate`.
//
// Uso: node scripts/gate/install-hook.mjs

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "pre-push.sh"), "utf8");

/** A versao de um hook da bateria: 1 para o primeiro, que so repassava para a pasta e levava outra marca; 0 se nao e nosso. */
const version = (hook) => Number(/^# bateria-braid (\d+)$/m.exec(hook)?.[1] ?? (hook.includes("# braid-gate") ? 1 : 0));

/** @returns {{ path: string, problem?: string }} `problem` quando ja ha um pre-push de outra origem, que nao e tocado. */
export function installHook(root) {
  const dir = resolve(root, execFileSync("git", ["-C", root, "rev-parse", "--git-path", "hooks"], { encoding: "utf8" }).trim());
  const path = join(dir, "pre-push");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (current && !version(current)) {
    return { path, problem: `${path} ja existe e nao e o da bateria. Chame \`sh scripts/gate/pre-push.sh\` de dentro dele, com a mesma entrada padrao.` };
  }
  // Uma worktree atrasada nao troca o hook de todas por um mais velho.
  if (current !== HOOK && version(current) <= version(HOOK)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, HOOK);
  }
  chmodSync(path, 0o755);
  return { path };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const { path, problem } = installHook(process.cwd());
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  } else console.log(`Hook da bateria em ${path}.`);
}
