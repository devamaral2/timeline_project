import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner } from "../executors/command-runner";
import { createLogger } from "../logger";
import { FakeWorkerApi, fixedTargets } from "../testing/fakes";
import { combineTargets, LocalWorktreeTargets } from "./discover";
import type { Mode } from "./mode";

describe("destinos locais", () => {
  let root: string;
  let paths: string[];
  let lines: string[];
  let created: { apiUrl: string; deviceKey: string }[];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "transcriber-targets-"));
    paths = [];
    lines = [];
    created = [];
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Uma worktree de mentira: a pasta, o `.env.local` e o arquivo da chave, quando pedidos. */
  async function worktree(path: string, options: { authPort?: string; keyFile?: string } = {}) {
    const dir = join(root, path);
    await mkdir(join(dir, ".agents", "runtime"), { recursive: true });
    if (options.authPort) await writeFile(join(dir, ".env.local"), `WEB_PORT=3100\nAUTH_PORT=${options.authPort}\n`);
    if (options.keyFile !== undefined) await writeFile(join(dir, ".agents", "runtime", "transcriber-key.json"), options.keyFile);
    paths.push(dir);
  }
  const keyFile = (key: string) => JSON.stringify({ keyId: "01ABC", key });

  const git: CommandRunner = async (command, args) => {
    expect([command, ...args]).toEqual(["git", "-C", root, "worktree", "list", "--porcelain"]);
    return { stdout: paths.map((path) => `worktree ${path}\nHEAD abc\nbranch refs/heads/x\n`).join("\n"), stderr: "" };
  };
  const discovery = () =>
    new LocalWorktreeTargets({
      repoDir: root,
      run: git,
      createApi: (apiUrl, deviceKey) => {
        created.push({ apiUrl, deviceKey });
        return new FakeWorkerApi();
      },
      log: createLogger((line) => lines.push(line)),
    });

  it("cada worktree com chave é um destino, no Auth local da porta dela", async () => {
    await worktree("principal-do-repo", {});
    await worktree("a/minha-branch", { authPort: "3105", keyFile: keyFile("bdk_a") });
    await worktree("sem-chave", { authPort: "3110" });

    const targets = await discovery().list();

    expect(targets.map((target) => [target.name, target.local])).toEqual([["minha-branch", true]]);
    expect(created).toEqual([{ apiUrl: "http://127.0.0.1:3105", deviceKey: "bdk_a" }]);
  });

  it("a principal, a primeira da lista, usa a porta 3002 quando o .env.local não diz outra", async () => {
    await worktree("repo", { keyFile: keyFile("bdk_main") });

    expect((await discovery().list()).map((target) => target.name)).toEqual(["principal"]);
    expect(created).toEqual([{ apiUrl: "http://127.0.0.1:3002", deviceKey: "bdk_main" }]);
  });

  it("duas worktrees com a mesma pasta final ganham nomes diferentes", async () => {
    await worktree("repo");
    await worktree("a/branch", { authPort: "3105", keyFile: keyFile("bdk_a") });
    await worktree("b/branch", { authPort: "3108", keyFile: keyFile("bdk_b") });

    expect((await discovery().list()).map((target) => target.name)).toEqual(["branch", "branch-2"]);
  });

  it("ignora a worktree cuja pasta já foi apagada", async () => {
    await worktree("repo");
    paths.push(join(root, "apagada"));

    expect(await discovery().list()).toEqual([]);
    expect(lines).toEqual([]);
  });

  it.each([
    ["que não é JSON", "{"],
    ["sem a chave", JSON.stringify({ keyId: "01ABC" })],
    ["com um valor que não é chave de dispositivo", JSON.stringify({ keyId: "01ABC", key: "token-secreto" })],
  ])("pula o arquivo %s, avisa uma vez e não mostra o conteúdo", async (_case, content) => {
    await worktree("repo");
    await worktree("quebrada", { authPort: "3105", keyFile: content });
    const found = discovery();

    expect(await found.list()).toEqual([]);
    expect(await found.list()).toEqual([]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("quebrada");
    expect(lines[0]).not.toContain("token-secreto");
  });

  it("não adivinha a porta de uma worktree secundária", async () => {
    await worktree("repo");
    await worktree("sem-porta", { keyFile: keyFile("bdk_a") });

    expect(await discovery().list()).toEqual([]);
    expect(lines[0]).toContain("AUTH_PORT");
  });

  it.each(["3105@evil.example", "evil.example", "0", "70000"])("só aceita um número como porta (%s)", async (port) => {
    await worktree("repo");
    await worktree("estranha", { authPort: port, keyFile: keyFile("bdk_a") });

    expect(await discovery().list()).toEqual([]);
    expect(created).toEqual([]);
  });

  it("se o git falha, a produção continua atendida", async () => {
    const production = { name: "produção", local: false, api: new FakeWorkerApi() };
    const broken = { list: async () => Promise.reject(new Error("não é um repositório git")) };
    const targets = combineTargets(production, broken, createLogger((line) => lines.push(line)));

    expect(await targets.list()).toEqual([production]);
    expect(await targets.list()).toEqual([production]);
    expect(lines.filter((line) => line.includes("não consegui listar"))).toHaveLength(1);
  });

  it("junta a produção, quando há, com as locais", async () => {
    const production = { name: "produção", local: false, api: new FakeWorkerApi() };
    const local = { name: "branch", local: true, api: new FakeWorkerApi() };
    const log = createLogger((line) => lines.push(line));

    expect(await combineTargets(production, fixedTargets(local), log).list()).toEqual([production, local]);
    expect(await combineTargets(null, fixedTargets(local), log).list()).toEqual([local]);
  });

  describe("modo", () => {
    const production = { name: "produção", local: false, api: new FakeWorkerApi() };
    const local = { name: "branch", local: true, api: new FakeWorkerApi() };
    const withMode = (mode: Mode, prod: typeof production | null = production) => {
      let current: { mode: Mode; invalid: string | null } = { mode, invalid: null };
      const targets = combineTargets(prod, fixedTargets(local), createLogger((line) => lines.push(line)), async () => current);
      return {
        targets,
        set: (next: Mode) => {
          current = { mode: next, invalid: null };
        },
      };
    };

    it.each([
      ["production", [production]],
      ["local", [local]],
      ["both", [production, local]],
    ] as const)("%s atende só o que o modo diz", async (mode, expected) => {
      expect(await withMode(mode).targets.list()).toEqual(expected);
    });

    it("a troca vale na volta seguinte, sem recriar nada, e vai ao log uma vez", async () => {
      const { targets, set } = withMode("local");
      expect(await targets.list()).toEqual([local]);
      expect(await targets.list()).toEqual([local]);
      set("production");
      expect(await targets.list()).toEqual([production]);
      expect(lines).toEqual(["INFO  modo: só as worktrees desta máquina", "INFO  modo: só a produção"]);
    });

    it("em modo local, se a descoberta das worktrees falha, a produção NÃO é atendida", async () => {
      const broken = { list: async () => Promise.reject(new Error("não é um repositório git")) };
      for (const [mode, expected] of [["local", []], ["both", [production]]] as const) {
        const targets = combineTargets(production, broken, createLogger(() => {}), async () => ({ mode, invalid: null }));
        expect(await targets.list()).toEqual(expected);
      }
    });

    it("em modo produção o git nem é consultado", async () => {
      const exploding = { list: async () => Promise.reject(new Error("não devia ser chamado")) };
      const targets = combineTargets(production, exploding, createLogger((line) => lines.push(line)), async () => ({ mode: "production", invalid: null }));
      expect(await targets.list()).toEqual([production]);
      expect(lines.some((line) => line.includes("não consegui listar"))).toBe(false);
    });

    it("pedir a produção sem ela configurada não atende ninguém e o log diz por quê", async () => {
      expect(await withMode("production", null).targets.list()).toEqual([]);
      expect(lines[0]).toContain("a produção não está configurada");
    });

    it("um arquivo de modo inválido é avisado uma vez e vale o padrão", async () => {
      const targets = combineTargets(production, fixedTargets(local), createLogger((line) => lines.push(line)), async () => ({ mode: "both", invalid: "lixo" }));
      expect(await targets.list()).toEqual([production, local]);
      await targets.list();
      expect(lines.filter((line) => line.includes('"lixo"'))).toHaveLength(1);
    });
  });
});
