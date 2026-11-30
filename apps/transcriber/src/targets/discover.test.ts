import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner } from "../executors/command-runner";
import { createLogger } from "../logger";
import { FakeWorkerApi, fixedTargets } from "../testing/fakes";
import { combineTargets, LocalWorktreeTargets } from "./discover";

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
    expect(lines).toHaveLength(1);
  });

  it("junta a produção, quando há, com as locais", async () => {
    const production = { name: "produção", local: false, api: new FakeWorkerApi() };
    const local = { name: "branch", local: true, api: new FakeWorkerApi() };
    const log = createLogger((line) => lines.push(line));

    expect(await combineTargets(production, fixedTargets(local), log).list()).toEqual([production, local]);
    expect(await combineTargets(null, fixedTargets(local), log).list()).toEqual([local]);
  });
});
