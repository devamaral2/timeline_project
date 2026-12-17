import { describe, expect, it } from "vitest";
import { insideContainer as detectContainer, readConfig, type ContainerProbe } from "./config";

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

describe("como o servico sabe que esta num container (P11)", () => {
  /** Uma sonda de mentira: sem arquivos, sem cgroup e sem variaveis, ou o que o teste der. */
  const probe = (parts: Partial<ContainerProbe> = {}): ContainerProbe => ({ fileExists: () => false, readFile: () => undefined, env: {}, ...parts });

  it("um host comum (sem marcador, cgroup do systemd, sem variavel do Kubernetes) nao e container", () => {
    expect(detectContainer(probe({ readFile: () => "0::/init.scope\n" }))).toBe(false);
  });

  it("/.dockerenv ou /run/.containerenv bastam", () => {
    expect(detectContainer(probe({ fileExists: (path) => path === "/.dockerenv" }))).toBe(true);
    expect(detectContainer(probe({ fileExists: (path) => path === "/run/.containerenv" }))).toBe(true);
  });

  it.each(["kubepods", "containerd", "docker"])("o cgroup do processo 1 com `%s` e container (runtimes do Kubernetes que nao criam os marcadores)", (word) => {
    const cgroup = `12:cpu:/${word}/burstable/pod1234/abcd\n0::/${word}/abcd\n`;

    expect(detectContainer(probe({ readFile: (path) => (path === "/proc/1/cgroup" ? cgroup : undefined) }))).toBe(true);
  });

  it("KUBERNETES_SERVICE_HOST definido e container; vazio nao e", () => {
    expect(detectContainer(probe({ env: { KUBERNETES_SERVICE_HOST: "10.43.0.1" } }))).toBe(true);
    expect(detectContainer(probe({ env: { KUBERNETES_SERVICE_HOST: "" } }))).toBe(false);
  });

  it("um /proc/1/cgroup que nao da para ler (macOS, sem /proc) nao quebra a leitura", () => {
    expect(detectContainer(probe({ readFile: () => undefined }))).toBe(false);
  });

  it("readConfig usa a sonda real quando nada e injetado, e o aviso cita o que ela procura", () => {
    const warnings: string[] = [];

    readConfig({ ...base, AGENT_SERVICE_SANDBOX: "container" }, { probe: probe(), warn: (message) => warnings.push(message) });

    expect(warnings[0]).toMatch(/kubepods/);
    expect(readConfig({ ...base, AGENT_SERVICE_SANDBOX: "container" }, { probe: probe({ env: { KUBERNETES_SERVICE_HOST: "x" } }) }).sandbox).toBe("container");
  });
});
