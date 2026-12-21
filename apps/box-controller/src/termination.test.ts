import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readConfig } from "./config";
import { reportStartFailure } from "./termination";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function terminationLog(): string {
  const folder = mkdtempSync(join(tmpdir(), "termination-"));
  folders.push(folder);
  const file = join(folder, "termination-log");
  writeFileSync(file, "");
  return file;
}

const failureOf = (env: Record<string, string>): unknown => {
  try {
    readConfig(env);
  } catch (error) {
    return error;
  }
  throw new Error("a configuracao deveria falhar");
};

describe("a mensagem de termino do controlador, que o deploy le", () => {
  it("leva so o nome das variaveis que faltam ou nao valem, nunca o valor", () => {
    const file = terminationLog();

    reportStartFailure(failureOf({ BOX_CONTROLLER_TOKEN: "s3gr3d0-curto", AGENT_BOX_IMAGE: "x", AGENT_BOX_CPU_LIMIT: "um" }), file);

    const written = readFileSync(file, "utf8");
    for (const name of ["BOX_CONTROLLER_TOKEN", "AGENT_BOX_MASTER_SECRET", "AGENT_BOX_CPU_LIMIT"]) expect(written).toContain(name);
    expect(written).not.toContain("s3gr3d0");
    expect(written).not.toMatch(/\bum\b/);
  });

  it("outro erro nao deixa texto nenhum, e sem o arquivo do Kubernetes nada e criado", () => {
    const file = terminationLog();
    reportStartFailure(new Error("listen EADDRINUSE s3gr3d0"), file);
    expect(readFileSync(file, "utf8")).toBe("");

    const absent = join(tmpdir(), "termination-inexistente", "log");
    reportStartFailure(failureOf({}), absent);
    expect(() => readFileSync(absent)).toThrow();
  });
});
