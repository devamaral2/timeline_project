import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const base = { AGENT_SERVICE_TOKEN: "t".repeat(32) };
const insideContainer = { containerExists: () => true };
const onTheHost = { containerExists: () => false };

describe("a configuracao do servico", () => {
  it("por padrao nao ha box: o coder nao tem workspace", () => {
    expect(readConfig(base)).toMatchObject({ sandbox: "none", workspace: { root: "/workspace" } });
  });

  it("AGENT_SERVICE_SANDBOX=container liga o workspace, com a raiz e o diretorio de trabalho", () => {
    expect(readConfig({ ...base, AGENT_SERVICE_SANDBOX: "container", WORKSPACE_ROOT: "/work", WORKSPACE_CWD: "repo" }, insideContainer)).toMatchObject({
      sandbox: "container",
      workspace: { root: "/work", cwd: "repo" },
    });
  });

  it("`container` sem um container de verdade (nem /.dockerenv nem /run/.containerenv) avisa e se comporta como `none` (P11)", () => {
    const warnings: string[] = [];

    const config = readConfig({ ...base, AGENT_SERVICE_SANDBOX: "container", WORKSPACE_ROOT: "/work" }, { ...onTheHost, warn: (message) => warnings.push(message) });

    expect(config.sandbox).toBe("none");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/AGENT_SERVICE_SANDBOX=container/);
    expect(warnings[0]).toMatch(/\/\.dockerenv/);
    expect(warnings[0]).toMatch(/host/);
  });

  it("dentro de um container o aviso nao sai", () => {
    const warnings: string[] = [];

    expect(readConfig({ ...base, AGENT_SERVICE_SANDBOX: "container" }, { ...insideContainer, warn: (message) => warnings.push(message) }).sandbox).toBe("container");
    expect(warnings).toEqual([]);
  });

  it("sem pedir o box a verificacao nem roda", () => {
    let asked = 0;

    readConfig(base, { containerExists: () => {
        asked += 1;
        return false;
      },
    });

    expect(asked).toBe(0);
  });

  it("so `container` liga o box: qualquer outro valor e recusado, nao tratado como desligado", () => {
    expect(() => readConfig({ ...base, AGENT_SERVICE_SANDBOX: "true" })).toThrow(/AGENT_SERVICE_SANDBOX/);
  });

  it("o token continua obrigatorio", () => {
    expect(() => readConfig({})).toThrow(/AGENT_SERVICE_TOKEN/);
  });
});
