import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const base = { AGENT_SERVICE_TOKEN: "t".repeat(32) };

describe("a configuracao do servico", () => {
  it("por padrao nao ha box: o coder nao tem workspace", () => {
    expect(readConfig(base)).toMatchObject({ sandbox: "none", workspace: { root: "/workspace" } });
  });

  it("AGENT_SERVICE_SANDBOX=container liga o workspace, com a raiz e o diretorio de trabalho", () => {
    expect(readConfig({ ...base, AGENT_SERVICE_SANDBOX: "container", WORKSPACE_ROOT: "/work", WORKSPACE_CWD: "repo" })).toMatchObject({
      sandbox: "container",
      workspace: { root: "/work", cwd: "repo" },
    });
  });

  it("so `container` liga o box: qualquer outro valor e recusado, nao tratado como desligado", () => {
    expect(() => readConfig({ ...base, AGENT_SERVICE_SANDBOX: "true" })).toThrow(/AGENT_SERVICE_SANDBOX/);
  });

  it("o token continua obrigatorio", () => {
    expect(() => readConfig({})).toThrow(/AGENT_SERVICE_TOKEN/);
  });
});
