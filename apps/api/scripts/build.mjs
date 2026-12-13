import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * O build de producao da API: so o `tsc`. Nenhum CLI de framework participa, e a API nao carrega assets (os agentes
 * rodam no apps/worker).
 */
const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(apiRoot, "dist");

rmSync(dist, { recursive: true, force: true });
execFileSync("tsc", ["-p", "tsconfig.build.json"], { cwd: apiRoot, stdio: "inherit" });
console.log(`API compilada em ${dist}`);
