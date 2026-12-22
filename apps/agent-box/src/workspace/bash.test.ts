import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestWorkspace, type TestWorkspace } from "./testing";

let ws: TestWorkspace;
beforeEach(async () => {
  ws = await createTestWorkspace();
});
afterEach(() => ws.cleanup());

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Espera `check` ficar verdadeiro; falha com a mensagem se o prazo passar. */
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const readPid = async (file: string): Promise<number> => Number((await readFile(file, "utf8")).trim());

describe("bash", () => {
  it("roda no diretorio de trabalho e devolve a saida", async () => {
    await writeFile(join(ws.root, "a.txt"), "x");

    const text = await ws.call("bash", { command: "pwd && ls" });

    expect(text).toBe(`${ws.root}\na.txt\n`);
  });

  it("saida com codigo diferente de zero e erro, e o texto diz o codigo", async () => {
    await expect(ws.call("bash", { command: "echo falhou >&2; exit 3" })).rejects.toThrow(/falhou[\s\S]*Command exited with code 3/);
  });

  it("junta stdout e stderr", async () => {
    const text = await ws.call("bash", { command: "echo out; echo err >&2" });

    expect(text).toContain("out");
    expect(text).toContain("err");
  });

  it("o limite de tempo mata o comando e diz isso", async () => {
    const started = Date.now();

    await expect(ws.call("bash", { command: "echo antes; sleep 30", timeout: 1 })).rejects.toThrow(/antes[\s\S]*Command timed out after 1 seconds/);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("o limite de tempo mata tambem os processos que o comando deixou", async () => {
    const pidFile = join(ws.root, "neto.pid");

    await expect(ws.call("bash", { command: `sleep 300 & echo $! > ${pidFile}; wait`, timeout: 1 })).rejects.toThrow(/timed out/);

    const pid = await readPid(pidFile);
    await until(() => !alive(pid), "the grandchild to die");
  });

  it("cancelar durante um comando longo mata a arvore de processos inteira (teste com PID)", async () => {
    const pidFile = join(ws.root, "neto.pid");
    const shellFile = join(ws.root, "shell.pid");
    const controller = new AbortController();
    // O shell, um filho (subshell em segundo plano) e um neto (sleep): tudo tem de morrer.
    const running = ws.call("bash", { command: `echo $$ > ${shellFile}; (sleep 300 & echo $! > ${pidFile}; wait) & wait` }, controller.signal);
    running.catch(() => undefined);
    await until(async () => (await readdir(ws.root)).includes("neto.pid") && (await readFile(pidFile, "utf8")).trim() !== "", "the grandchild to start");
    const grandchild = await readPid(pidFile);
    const shell = await readPid(shellFile);
    expect(alive(grandchild)).toBe(true);
    expect(alive(shell)).toBe(true);

    controller.abort();

    await expect(running).rejects.toThrow(/Command aborted/);
    await until(() => !alive(grandchild) && !alive(shell), "the whole process tree to die");
  });

  it("um comando ja cancelado nem comeca", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(ws.call("bash", { command: `touch ${join(ws.root, "nao-pode-existir")}` }, controller.signal)).rejects.toThrow(/abort/i);
    expect(await readdir(ws.root)).toEqual([]);
  });

  it("o comando nao herda as chaves do box: so um ambiente minimo", async () => {
    vi.stubEnv("OP_SERVICE_ACCOUNT_TOKEN", "t".repeat(40));
    vi.stubEnv("OPENROUTER_API_KEY", "sk-segredo");
    try {
      const text = await ws.call("bash", { command: "env" });

      expect(text).not.toContain("OP_SERVICE_ACCOUNT_TOKEN");
      expect(text).not.toContain("sk-segredo");
      expect(text).toContain("PATH=");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("barra um comando destrutivo e o motivo volta como erro da tool; nada roda", async () => {
    await writeFile(join(ws.root, "a.txt"), "x");

    // (O workspace de teste mora em /tmp, onde `rm -rf` e permitido: o alvo aqui e um caminho que nao existe, fora de /tmp.)
    await expect(ws.call("bash", { command: "echo antes > feito.txt; rm -rf /var/nao-existe-xyz && echo apagou" })).rejects.toThrow(
      /^Blocked destructive bash command "echo antes > feito.txt; rm -rf \/var\/nao-existe-xyz && echo apagou"/,
    );
    expect(await readdir(ws.root)).toEqual(["a.txt"]);
  });
});

describe("a saida longa do bash", () => {
  it("acima de 2.000 linhas traz o fim e o caminho do arquivo com o texto inteiro", async () => {
    const text = await ws.call("bash", { command: "seq 1 3000" });

    expect(text).toContain("3000");
    expect(text).not.toMatch(/^1$/m);
    const path = /Full output: (\S+?)\]/.exec(text)?.[1];
    expect(path, text.slice(-300)).toBeDefined();
    expect(text).toMatch(/\[Showing lines 1001-3000 of 3000\./);
    // O caminho e legivel pelo `read` confinado: o modelo consegue buscar o resto.
    const full = await ws.call("read", { path: path as string, offset: 1, limit: 3 });
    expect(full).toContain("1\n2\n3");
    // ... mas a pasta das saidas nunca e gravavel.
    await expect(ws.call("write", { path: path as string, content: "x" })).rejects.toThrow(/outside the workspace/);
  });

  it("acima de 50 KB corta por bytes", async () => {
    const text = await ws.call("bash", { command: "head -c 120000 /dev/zero | tr '\\0' 'a' | fold -w 100" });

    expect(Buffer.byteLength(text)).toBeLessThan(52 * 1024 + 400);
    expect(text).toContain("50.0KB limit");
    expect(text).toMatch(/Full output: \S+\]/);
  });

  it("a saida que cabe nao ganha aviso nem arquivo", async () => {
    expect(await ws.call("bash", { command: "echo oi" })).toBe("oi\n");
  });
});
