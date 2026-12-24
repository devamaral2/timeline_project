// Roda os testes que o vitest, o Playwright e o Gradle nao enxergam: os dos scripts (`*.test.mjs`, no node:test) e os de
// shell (`*.test.sh`). Procura no git em vez de manter uma lista, para um teste novo nunca ficar de fora.
//
// Uso: node scripts/gate/script-tests.mjs [--list]   (ou: pnpm scripts:test)

import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function scriptTests(root) {
  const files = execFileSync("git", ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "--", "*.test.mjs", "*.test.cjs", "*.test.js", "*.test.sh"], { encoding: "utf8" });
  const all = [...new Set(files.split("\n").filter(Boolean))].sort();
  return { node: all.filter((file) => !file.endsWith(".sh")), shell: all.filter((file) => file.endsWith(".sh")) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const { node, shell } = scriptTests(process.cwd());
  if (process.argv.includes("--list")) {
    console.log([...node, ...shell].join("\n"));
  } else {
    const run = (command, args) => spawnSync(command, args, { stdio: "inherit" }).status === 0;
    const passed = [
      run(process.execPath, ["--test", "--test-concurrency=4", ...node]),
      ...shell.map((file) => {
        const ok = run("bash", [file]);
        console.log(`${ok ? "ok" : "FALHOU"} ${file}`);
        return ok;
      }),
    ];
    process.exitCode = passed.every(Boolean) ? 0 : 1;
  }
}
