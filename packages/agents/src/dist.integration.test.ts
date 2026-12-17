import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const packageDir = resolve(__dirname, "..");

function run(command: string, args: string[]) {
  return spawnSync(command, args, { cwd: packageDir, encoding: "utf8", timeout: 120_000 });
}

/**
 * O vitest resolve o pacote a partir do fonte e nao enxerga o que so quebra no `node` com o `dist`: o repositorio e
 * CommonJS, o pi so existe em ESM. Aqui o pacote e construido e o `node` de verdade o executa (`scripts/smoke-dist.cjs`).
 */
describe("o pacote construido", () => {
  it("o store carrega sem o pi e o montador roda o pi por import() dentro do CommonJS", () => {
    const build = run(process.execPath, [resolve(packageDir, "../../node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json"]);
    expect(build.stdout + build.stderr).toBe("");
    expect(build.status).toBe(0);

    const smoke = run(process.execPath, ["scripts/smoke-dist.cjs"]);

    expect(smoke.stderr).toBe("");
    expect(smoke.status).toBe(0);
    expect(smoke.stdout).toContain("store: ok");
    expect(smoke.stdout).toContain("assembler: ok");
  });

  it("o catalogo carrega sem o pi e o completeStructured roda o zod e o pi no CommonJS", () => {
    const build = run(process.execPath, [resolve(packageDir, "../../node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json"]);
    expect(build.stdout + build.stderr).toBe("");
    expect(build.status).toBe(0);

    const smoke = run(process.execPath, ["scripts/smoke-dist-structured.cjs"]);

    expect(smoke.stderr).toBe("");
    expect(smoke.status).toBe(0);
    expect(smoke.stdout).toContain("catalog: ok");
    expect(smoke.stdout).toContain("structured: ok");
  });

  it("o protocolo carrega sem o pi nem o banco e o runtime carrega sem o banco (servico do agente)", () => {
    const build = run(process.execPath, [resolve(packageDir, "../../node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json"]);
    expect(build.stdout + build.stderr).toBe("");
    expect(build.status).toBe(0);

    const smoke = run(process.execPath, ["scripts/smoke-dist-runtime.cjs"]);

    expect(smoke.stderr).toBe("");
    expect(smoke.status).toBe(0);
    expect(smoke.stdout).toContain("service-protocol: ok");
    expect(smoke.stdout).toContain("runtime: ok");
  });
});
