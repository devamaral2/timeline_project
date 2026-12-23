// Instala o `pre-push` que exige o comprovante da bateria. O git tem uma pasta de hooks so para todas as worktrees do
// clone, entao ele so repassa para o script da worktree que esta empurrando; numa branch anterior a bateria (sem o
// script) ele nao faz nada. Idempotente: roda no provisionamento da worktree e a cada `pnpm gate`.
//
// Uso: node scripts/gate/install-hook.mjs

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MARK = "# braid-gate";
const HOOK = `#!/bin/sh
${MARK}: exige o comprovante da bateria (pnpm gate). Gerado por scripts/gate/install-hook.mjs.
[ -f scripts/gate/pre-push.mjs ] || exit 0
exec node scripts/gate/pre-push.mjs "$@"
`;

/** @returns {{ path: string, problem?: string }} `problem` quando ja ha um pre-push de outra origem, que nao e tocado. */
export function installHook(root) {
  const dir = resolve(root, execFileSync("git", ["-C", root, "rev-parse", "--git-path", "hooks"], { encoding: "utf8" }).trim());
  const path = join(dir, "pre-push");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (current && !current.includes(MARK)) {
    return { path, problem: `${path} ja existe e nao e o da bateria. Chame \`node scripts/gate/pre-push.mjs "$@"\` de dentro dele.` };
  }
  if (current !== HOOK) {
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
