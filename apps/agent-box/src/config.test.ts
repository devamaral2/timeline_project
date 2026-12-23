import { describe, expect, it } from "vitest";
import { insideContainer as detectContainer, readConfig, type ContainerProbe } from "./config";

const JWKS = "https://auth.example.com/.well-known/jwks.json";
const base = { AGENT_BOX_AUTH_JWKS_URL: JWKS, AGENT_BOX_OWNER_USER_ID: "u-1" };
const inContainer = { containerExists: () => true };
const onTheHost = { containerExists: () => false };

describe("a configuracao do box", () => {
  it("os padroes: porta 3800, 127.0.0.1, /workspace, posse de 30 minutos e no maximo 4 execucoes", () => {
    expect(readConfig(base, inContainer)).toMatchObject({
      port: 3800,
      host: "127.0.0.1",
      workspaceRoot: "/workspace",
      idleMs: 30 * 60 * 1000,
      maxRuns: 4,
    });
  });

  it("a porta, o host, a raiz, a espera da posse e o teto vem das variaveis AGENT_BOX_*", () => {
    expect(
      readConfig(
        { ...base, AGENT_BOX_PORT: "3851", AGENT_BOX_HOST: "0.0.0.0", WORKSPACE_ROOT: "/work", AGENT_BOX_IDLE_MS: "60000", AGENT_BOX_MAX_RUNS: "2" },
        inContainer,
      ),
    ).toMatchObject({ port: 3851, host: "0.0.0.0", workspaceRoot: "/work", idleMs: 60000, maxRuns: 2 });
  });

  it("o Chromium do navegador do coder vem de AGENT_BOX_CHROMIUM_PATH, e sem ele o Playwright procura o proprio", () => {
    expect(readConfig(base, inContainer).chromiumPath).toBeUndefined();
    expect(readConfig({ ...base, AGENT_BOX_CHROMIUM_PATH: "/usr/bin/chromium" }, inContainer).chromiumPath).toBe("/usr/bin/chromium");
  });

  it("AGENT_BOX_SCREEN=1 liga a tela no box do conteiner; sem ele, nao ha tela", () => {
    expect(readConfig(base, inContainer).screen).toBe(false);
    expect(readConfig({ ...base, AGENT_BOX_SCREEN: "1" }, inContainer).screen).toBe(true);
  });

  it("no modo local nao ha tela, mesmo com AGENT_BOX_SCREEN=1; num host sem aval tambem nao", () => {
    expect(readConfig({ ...base, AGENT_BOX_SCREEN: "1", AGENT_BOX_MODE: "local", HOME: "/home/dono" }, onTheHost).screen).toBe(false);
    expect(readConfig({ ...base, AGENT_BOX_SCREEN: "1" }, onTheHost).screen).toBe(false);
  });

  it("AGENT_BOX_EGRESS_PROXY e a saida do box do conteiner; sem ele nao ha, e o modo local o ignora (ADR 0084)", () => {
    const proxy = "http://10.43.0.200:3128";
    expect(readConfig(base, inContainer).egressProxy).toBeUndefined();
    expect(readConfig({ ...base, AGENT_BOX_EGRESS_PROXY: proxy }, inContainer).egressProxy).toBe(proxy);
    expect(readConfig({ ...base, AGENT_BOX_EGRESS_PROXY: proxy, AGENT_BOX_MODE: "local", HOME: "/home/dono" }, onTheHost).egressProxy).toBeUndefined();
    expect(() => readConfig({ ...base, AGENT_BOX_EGRESS_PROXY: "10.43.0.200" }, inContainer)).toThrow("AGENT_BOX_EGRESS_PROXY");
  });

  it("dentro de um container as ferramentas ficam ligadas", () => {
    expect(readConfig(base, inContainer).tools).toEqual({ enabled: true });
  });

  it("num host, sem aval, o box sobe so com /health e diz por que (as ferramentas seriam as da maquina do dono)", () => {
    const { tools } = readConfig(base, onTheHost);

    expect(tools.enabled).toBe(false);
    expect(tools.enabled ? "" : tools.reason).toMatch(/AGENT_BOX_ALLOW_HOST/);
    expect(tools.enabled ? "" : tools.reason).toMatch(/\/\.dockerenv/);
  });

  it("AGENT_BOX_ALLOW_HOST=1 liga as ferramentas num host (desenvolvimento e testes); outro valor nao", () => {
    expect(readConfig({ ...base, AGENT_BOX_ALLOW_HOST: "1" }, onTheHost).tools).toEqual({ enabled: true });
    expect(readConfig({ ...base, AGENT_BOX_ALLOW_HOST: "true" }, onTheHost).tools.enabled).toBe(false);
  });

  it("o sandbox do Chromium fica ligado fora de um conteiner: no modo local e no computador com o aval do dev", () => {
    expect(readConfig({ ...base, AGENT_BOX_MODE: "local", HOME: "/home/dono" }, onTheHost).browserSandbox).toBe(true);
    expect(readConfig({ ...base, AGENT_BOX_ALLOW_HOST: "1" }, onTheHost).browserSandbox).toBe(true);
    // O modo local e o computador do dono, mesmo num conteiner de desenvolvimento.
    expect(readConfig({ ...base, AGENT_BOX_MODE: "local", HOME: "/home/dono" }, inContainer).browserSandbox).toBe(true);
  });

  it("no box dentro de um conteiner o sandbox do Chromium fica desligado: com as restricoes do pod ele nao sobe", () => {
    expect(readConfig(base, inContainer).browserSandbox).toBe(false);
  });

  it("o box confere o token do auth pelo JWKS dele: o endereco e obrigatorio e validado (ADR 0061)", () => {
    const owner = { AGENT_BOX_OWNER_USER_ID: "u-1" };

    expect(readConfig({ ...owner, AGENT_BOX_AUTH_JWKS_URL: JWKS }, inContainer)).toMatchObject({ authJwksUrl: JWKS });
    expect(readConfig(base, inContainer)).not.toHaveProperty("tokenSecret");
    expect(() => readConfig(owner, inContainer)).toThrow(/AGENT_BOX_AUTH_JWKS_URL/);
    expect(() => readConfig({ ...base, AGENT_BOX_AUTH_JWKS_URL: "file:///etc/passwd" }, inContainer)).toThrow(/AGENT_BOX_AUTH_JWKS_URL/);
  });

  it("o dono do box e obrigatorio: um box sem dono nao sobe", () => {
    expect(() => readConfig({ AGENT_BOX_AUTH_JWKS_URL: JWKS }, inContainer)).toThrow(/AGENT_BOX_OWNER_USER_ID/);
    expect(() => readConfig({ ...base, AGENT_BOX_OWNER_USER_ID: "  " }, inContainer)).toThrow(/AGENT_BOX_OWNER_USER_ID/);
    expect(readConfig(base, inContainer).ownerUserId).toBe("u-1");
  });

  it("no modo container o estado fica em WORKSPACE_ROOT/.box e cada projeto tem a pasta dele", () => {
    expect(readConfig(base, inContainer)).toMatchObject({ mode: "container", layout: { kind: "projects" }, stateRoot: "/workspace/.box" });
  });

  it("o modo local liga as ferramentas no host, na pasta pessoal por padrao, com o estado fora dela", () => {
    const config = readConfig({ ...base, AGENT_BOX_MODE: "local", HOME: "/home/dono" }, onTheHost);
    expect(config.tools).toEqual({ enabled: true });
    expect(config.layout).toEqual({ kind: "local", folder: "/home/dono" });
    expect(config.stateRoot).toBe("/home/dono/.local/state/braid-agent-box");
    expect(readConfig({ ...base, AGENT_BOX_MODE: "local", AGENT_BOX_LOCAL_ROOT: "/srv/codigo", AGENT_BOX_STATE_DIR: "/tmp/estado" }, onTheHost)).toMatchObject({
      layout: { kind: "local", folder: "/srv/codigo" },
      stateRoot: "/tmp/estado",
    });
  });
});

describe("como o box sabe que esta num container (P11)", () => {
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

  it("readConfig usa a sonda quando nada mais e injetado", () => {
    expect(readConfig(base, { probe: probe() }).tools.enabled).toBe(false);
    expect(readConfig(base, { probe: probe({ env: { KUBERNETES_SERVICE_HOST: "x" } }) }).tools).toEqual({ enabled: true });
  });
});
