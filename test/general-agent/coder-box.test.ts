import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createUserBoxDirectory } from "../../apps/worker/src/agents/general-agent/capabilities/box-directory";
import { type BoxAuth, type BoxProcess, callBoxTool, findChromium, startBox, startBoxAuth } from "./box-process";
import { openRoleHarness, waitFor, type RoleHarness } from "./harness";

/**
 * O `coder` no worker com as maos no box (ADR 0050, ticket 416), de ponta a ponta: o box e um processo de verdade
 * (`apps/agent-box`, numa pasta temporaria), o worker e o `AgentWorker` com o handler do `chat-turn`, e o modelo e o roteirizado
 * do pi. Aqui ficam as costuras entre os dois: o token, a chave de idempotencia, a retomada depois de uma queda, o cancelamento e o
 * desligamento. O que o box garante sozinho (o diario, a posse, a trava de comando) esta em `apps/agent-box/src/server.test.ts`.
 */
const USER = "u1";
const PROJECT = "proj-a";
const RETRY_MS = 800;

let harness: RoleHarness;
let boxAuth: BoxAuth;
let box: BoxProcess;
let scratch: string;
/** Os processos que os comandos dos testes deixaram vivos: nada que um teste largou no ar sobrevive a ele. */
const pidFiles: string[] = [];

beforeAll(async () => {
  harness = await openRoleHarness({ customTypes: true });
  boxAuth = await startBoxAuth();
}, 60_000);
afterAll(async () => {
  await harness.close();
  await boxAuth.close();
});
beforeEach(async () => {
  box = await startBox({ authJwksUrl: boxAuth.jwksUrl });
  scratch = mkdtempSync(join(tmpdir(), "coder-box-"));
});
afterEach(async () => {
  for (const file of pidFiles.splice(0)) {
    try {
      process.kill(-Number(readFileSync(file, "utf8").trim()), "SIGKILL");
    } catch {
      // Ja morreu.
    }
  }
  await box.stop();
  rmSync(scratch, { recursive: true, force: true });
});

const environment = (boxOverrides: Record<string, unknown> = {}) => ({
  box: { directory: createUserBoxDirectory({ localUrl: box.url }), retryMs: RETRY_MS, ...boxOverrides },
  runTokenIssuer: boxAuth.issuer,
});
/**
 * O corte do fetch do Node numa resposta lenta (`headersTimeout` do undici, ~300 s), reduzido para `ms`: so a `tools/call` e cortada,
 * a requisicao de verdade e abortada e o fetch rejeita como o do Node rejeita (`TypeError: fetch failed`, `cause.code`).
 */
const cuttingFetch =
  (ms: number): typeof fetch =>
  async (input, init) => {
    if (typeof init?.body !== "string" || !init.body.includes('"tools/call"')) return fetch(input, init);
    const controller = new AbortController();
    init.signal?.addEventListener("abort", () => controller.abort(init.signal?.reason), { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) }));
      }, ms);
    });
    try {
      return await Promise.race([fetch(input, { ...init, signal: controller.signal }), cut]);
    } finally {
      clearTimeout(timer);
    }
  };
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidOf = (file: string) => Number(readFileSync(file, "utf8").trim());
/** As linhas de comando de todos os processos da maquina: o navegador do box leva a pasta do projeto no `--output-dir`. */
const psLines = () => execFileSync("ps", ["-eo", "args="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split("\n");

type Faux = Awaited<ReturnType<typeof createFauxModel>>;
type Context = Parameters<typeof systemSeenBy>[0] & { messages: { role: string; isError?: boolean; content: { type: string; text?: string }[] }[] };
type Message = Context["messages"][number];
const resultsOf = (context: Context) =>
  context.messages
    .filter((message) => message.role === "toolResult")
    .map((message) => ({ isError: message.isError === true, text: message.content.map((block) => block.text ?? "").join("\n") }));

/** A chamada de uma ferramenta num turno do modelo roteirizado. */
const toolTurn = (model: Faux, ...calls: [name: string, args: Record<string, unknown>, id: string][]) =>
  model.ai.fauxAssistantMessage(
    calls.map(([name, args, id]) => model.ai.fauxToolCall(name, args, { id })),
    { stopReason: "toolUse" },
  );

const coder = { yes: { code: 0.99 } };

describe("o coder com o box", () => {
  it("le, escreve e roda bash no workspace do projeto; o AGENTS.md do repositorio fecha o prompt e a posse sai ao fim", async () => {
    await mkdir(join(box.root, PROJECT), { recursive: true });
    await writeFile(join(box.root, PROJECT, "AGENTS.md"), "# Regras do repo\nUse tabs, nunca espacos.");
    const model = await createFauxModel();
    let seen: ReturnType<typeof systemSeenBy> | undefined;
    let results: ReturnType<typeof resultsOf> = [];
    model.faux.setResponses([
      ((context: Context) => {
        seen = systemSeenBy(context);
        return toolTurn(model, ["write", { path: "notas/oi.txt", content: "ola" }, "c1"]);
      }) as never,
      toolTurn(model, ["bash", { command: "tr a-z A-Z < notas/oi.txt > saida.txt && cat saida.txt" }, "c2"]),
      toolTurn(model, ["read", { path: "saida.txt" }, "c3"], ["read", { path: "nao-existe.txt" }, "c4"]),
      ((context: Context) => {
        results = resultsOf(context);
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment() }));

    expect(finished.status).toBe("succeeded");
    expect(await readFile(join(box.root, PROJECT, "notas/oi.txt"), "utf8")).toBe("ola");
    expect(await readFile(join(box.root, PROJECT, "saida.txt"), "utf8")).toBe("OLA");
    expect(results.map((result) => result.isError)).toEqual([false, false, false, true]);
    expect(results[1]?.text).toContain("OLA");
    expect(results[2]?.text).toContain("OLA");
    // As tools do box entram no modelo, a instrucao delas e a do box, e o AGENTS.md do repositorio e a ultima coisa do prompt.
    expect(seen?.tools).toEqual(expect.arrayContaining(["bash", "edit", "find", "grep", "ls", "read", "write", "codemode"]));
    // O coder tambem cria e registra os tipos da pessoa, e desenha telas na resposta (ADR 0073 e 0074).
    expect(seen?.tools).toEqual(expect.arrayContaining(["list_custom_types", "create_custom_type", "update_custom_type", "save_custom_record"]));
    expect(seen?.text).toContain("# Telas na resposta");
    const instructions = seen?.text.indexOf("Workspace tools") ?? -1;
    const skills = seen?.text.indexOf("<available_skills>") ?? -1;
    const repository = seen?.text.indexOf("Use tabs, nunca espacos.") ?? -1;
    expect(instructions).toBeGreaterThan(-1);
    expect(repository).toBeGreaterThan(skills);
    expect(skills).toBeGreaterThan(instructions);
    expect(seen?.text.trimEnd().endsWith("Use tabs, nunca espacos.")).toBe(true);
    expect((await harness.log(runId)).some((entry) => entry.type === "role.applied")).toBe(false);
    // O fim da execucao libera a posse do projeto: outra execucao entra no mesmo workspace sem esperar a posse vencer.
    const other = await callBoxTool(box, boxAuth.token({ runId: "outra-execucao", projectId: PROJECT }), "bash", { command: "echo livre" });
    expect(other).toEqual({ isError: false, text: expect.stringContaining("livre") });
  });

  /** O que um `git clone <url>` deixa, sem rede: a pasta com o `.git` e o `AGENTS.md`. */
  const CLONE = "mkdir -p meu-repo && git -C meu-repo init -q && echo 'Use tabs no clone.' > meu-repo/AGENTS.md";
  const times = (text: string) => text.split("Use tabs no clone.").length - 1;

  it("o AGENTS.md de um repositorio ja clonado numa subpasta entra no prompt", async () => {
    await mkdir(join(box.root, PROJECT, "meu-repo/.git"), { recursive: true });
    await writeFile(join(box.root, PROJECT, "meu-repo/AGENTS.md"), "Use tabs no clone.");
    const model = await createFauxModel();
    const prompts: string[] = [];
    model.faux.setResponses([((context: Context) => (prompts.push(systemSeenBy(context).text), model.ai.fauxAssistantMessage("pronto"))) as never]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

    await harness.settle(runId, harness.options(model, { ...coder, environment: environment() }));

    expect(prompts).toEqual([expect.stringContaining("## meu-repo/AGENTS.md\n\nUse tabs no clone.")]);
  });

  it("o do repositorio clonado no meio da execucao entra na chamada seguinte ao modelo, uma vez so", async () => {
    const model = await createFauxModel();
    const prompts: string[] = [];
    const answer = (message: unknown) => ((context: Context) => (prompts.push(systemSeenBy(context).text), message)) as never;
    model.faux.setResponses([
      answer(toolTurn(model, ["bash", { command: CLONE }, "c1"])),
      answer(toolTurn(model, ["bash", { command: "ls meu-repo" }, "c2"])),
      answer(model.ai.fauxAssistantMessage("pronto")),
    ]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment() }));

    expect(finished.status).toBe("succeeded");
    expect(prompts.map(times)).toEqual([0, 1, 1]);
  });

  it("o worker desliga depois do clone e antes da chamada seguinte: a retomada entrega o AGENTS.md ao modelo", async () => {
    const model = await createFauxModel();
    const pid = join(scratch, "pid");
    pidFiles.push(pid);
    const prompts: string[] = [];
    model.faux.setResponses([
      toolTurn(model, ["bash", { command: `${CLONE}; echo $$ > ${pid}; sleep 2` }, "c1"]),
      ((context: Context) => (prompts.push(systemSeenBy(context).text), model.ai.fauxAssistantMessage("pronto"))) as never,
    ]);
    const options = harness.options(model, { ...coder, environment: environment() });
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });
    const workerA = harness.worker(options);
    await workerA.tick();
    await waitFor(() => existsSync(pid));
    await workerA.shutdown();

    const finished = await harness.settle(runId, options);

    expect(finished.status).toBe("succeeded");
    expect(prompts.map(times)).toEqual([1]);
  });

  it("a execucao de outro usuario nunca usa o box do dono (ADR 0057): o box recusa o token, o coder roda como researcher e nada e tocado", async () => {
    const model = await createFauxModel();
    let seen: ReturnType<typeof systemSeenBy> | undefined;
    model.faux.setResponses([
      ((context: Context) => {
        seen = systemSeenBy(context);
        return model.ai.fauxAssistantMessage("sem box");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: "u2", projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment({ connectTimeoutMs: 2000 }) }));

    expect(finished.status).toBe("succeeded");
    expect((await harness.log(runId)).find((entry) => entry.type === "role.applied")?.payload).toEqual({ requested: "coder", applied: "researcher", reason: "box_unavailable" });
    for (const name of ["bash", "write", "read"]) expect(seen?.tools, name).not.toContain(name);
    expect(existsSync(join(box.root, PROJECT))).toBe(false);
    // O token de u2, assinado pelo auth, tambem nao abre o box de u1 direto: o box e de outro dono.
    const response = await fetch(`${box.url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${boxAuth.token({ runId: "r", projectId: PROJECT, userId: "u2" })}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ls", arguments: {} } }),
    });
    expect(response.status).toBe(403);
  });

  it("o box morre no meio de um bash: o modelo recebe erro de ferramenta e a execucao termina normalmente", async () => {
    const pid = join(scratch, "pid");
    pidFiles.push(pid);
    const model = await createFauxModel();
    let results: ReturnType<typeof resultsOf> = [];
    model.faux.setResponses([
      toolTurn(model, ["bash", { command: `echo $$ > ${pid}; sleep 30` }, "c1"]),
      ((context: Context) => {
        results = resultsOf(context);
        return model.ai.fauxAssistantMessage("o box caiu");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });
    const worker = harness.worker(harness.options(model, { ...coder, environment: environment() }));

    await worker.tick();
    await waitFor(() => existsSync(pid));
    await box.kill();
    await worker.idle();

    const run = await harness.store.runs.get(runId);
    expect(run).toMatchObject({ status: "succeeded", result: { text: "o box caiu" } });
    expect(results).toHaveLength(1);
    expect(results[0]?.isError).toBe(true);
    expect(results[0]?.text).toMatch(/box n.o respondeu/);
    expect(await harness.store.jobs.forRun(runId)).toMatchObject({ attempts: 1 });
  });

  it("o worker desliga no meio de um bash longo: o comando segue no box e a retomada recebe o resultado do mesmo comando, que rodou uma vez", async () => {
    const counter = join(scratch, "contador");
    const pid = join(scratch, "pid");
    pidFiles.push(pid);
    const model = await createFauxModel();
    let results: ReturnType<typeof resultsOf> = [];
    model.faux.setResponses([
      toolTurn(model, ["bash", { command: `echo $$ > ${pid}; echo x >> ${counter}; sleep 2; echo terminou-$(wc -l < ${counter})` }, "c1"]),
      ((context: Context) => {
        results = resultsOf(context);
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const options = harness.options(model, { ...coder, environment: environment() });
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });
    const workerA = harness.worker(options);

    await workerA.tick();
    await waitFor(() => existsSync(counter) && existsSync(pid));
    await workerA.shutdown();

    // Desligar o worker nao mata o comando.
    expect(alive(pidOf(pid))).toBe(true);
    expect((await harness.store.runs.get(runId))?.status).not.toBe("succeeded");
    // Nem larga a posse do workspace: outra execucao do projeto ainda o encontra ocupado.
    const other = await callBoxTool(box, boxAuth.token({ runId: "outra-execucao", projectId: PROJECT }), "bash", { command: "echo livre" });
    expect(other.isError).toBe(true);
    expect(other.text).toContain("ocupado");

    const finished = await harness.settle(runId, options);

    expect(finished).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ isError: false, text: expect.stringContaining("terminou-1") });
    expect((await readFile(counter, "utf8")).trim().split("\n")).toEqual(["x"]);
    expect(await harness.store.jobs.forRun(runId)).toMatchObject({ attempts: 1, interruptions: 1 });
    // A retomada repetiu a chamada sem resposta (com a mesma chave): foi o diario do box que a segurou, nao um segundo comando.
    const log = await harness.store.log.read(runId, { afterSeq: 0, limit: 1000 });
    expect(log.find((entry) => entry.type === "run.resumed")?.payload).toMatchObject({ unansweredToolCalls: ["c1"] });
  });

  describe.each([
    ["o prazo da requisicao do cliente (RequestTimeout do SDK)", () => environment({ requestTimeoutMs: 400 })],
    ["o corte do fetch do Node na resposta lenta (headersTimeout do undici)", () => environment({ fetch: cuttingFetch(400) })],
  ])("um bash mais longo que %s", (_name, boxEnvironment) => {
    it("com o box vivo o cliente re-anexa com a mesma chave, sem contar na queda: o modelo recebe o resultado do mesmo comando, que rodou uma vez", async () => {
      const counter = join(scratch, "contador");
      const model = await createFauxModel();
      let results: ReturnType<typeof resultsOf> = [];
      model.faux.setResponses([
        toolTurn(model, ["bash", { command: `echo x >> ${counter}; sleep 2; echo terminou-$(wc -l < ${counter})` }, "c1"]),
        ((context: Context) => {
          results = resultsOf(context);
          return model.ai.fauxAssistantMessage("pronto");
        }) as never,
      ]);
      const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

      // O comando dura 2 s: bem mais que o prazo da requisicao (400 ms) e que `retryMs` (800 ms), que so conta a queda do box.
      const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: boxEnvironment() }));

      expect(finished).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
      expect(results).toEqual([{ isError: false, text: expect.stringContaining("terminou-1") }]);
      expect((await readFile(counter, "utf8")).trim().split("\n")).toEqual(["x"]);
    }, 30_000);
  });

  it("passado o prazo da propria tool o cliente desiste com a verdade: o comando passou do prazo, nao que o box nao respondeu", async () => {
    const pid = join(scratch, "pid");
    pidFiles.push(pid);
    const model = await createFauxModel();
    let results: ReturnType<typeof resultsOf> = [];
    model.faux.setResponses([
      toolTurn(model, ["bash", { command: `echo $$ > ${pid}; sleep 20` }, "c1"]),
      ((context: Context) => {
        results = resultsOf(context);
        return model.ai.fauxAssistantMessage("passou");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment({ requestTimeoutMs: 300, toolTimeoutMs: 1200 }) }));

    expect(finished.status).toBe("succeeded");
    expect(results).toHaveLength(1);
    expect(results[0]?.isError).toBe(true);
    expect(results[0]?.text).toMatch(/passou do prazo/);
    expect(results[0]?.text).not.toMatch(/box n.o respondeu/);
  }, 30_000);

  it("o cancelamento do dono mata o comando no box e libera o workspace", async () => {
    const pid = join(scratch, "pid");
    pidFiles.push(pid);
    const model = await createFauxModel();
    model.faux.setResponses([toolTurn(model, ["bash", { command: `echo $$ > ${pid}; sleep 60` }, "c1"])]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });
    const worker = harness.worker(harness.options(model, { ...coder, environment: environment() }));

    await worker.tick();
    await waitFor(() => existsSync(pid));
    const target = pidOf(pid);
    expect(alive(target)).toBe(true);
    expect(await worker.cancel(runId, USER)).toBe("requested");
    await worker.idle();

    await waitFor(() => !alive(target));
    expect((await harness.store.runs.get(runId))?.status).toBe("cancelled");
    const other = await callBoxTool(box, boxAuth.token({ runId: "outra-execucao", projectId: PROJECT }), "bash", { command: "echo livre" });
    expect(other.isError).toBe(false);
  });

  it("o navegador e do box: o coder abre uma pagina, tira o print, le o print com `read` e o modelo recebe a imagem; o fim da execucao fecha o navegador", async () => {
    await box.stop();
    box = await startBox({ chromium: findChromium(), authJwksUrl: boxAuth.jwksUrl });
    // Uma pagina sem rede: o navegador do box nao abre o que e do computador dele (um servidor no loopback, inclusive).
    const url = "data:text/html,<!doctype html><h1>Ola do navegador do box</h1>";
    const model = await createFauxModel();
    let seen: ReturnType<typeof systemSeenBy> | undefined;
    let shot = "";
    let last: Message | undefined;
    let duringRun: string[] = [];
    model.faux.setResponses([
      ((context: Context) => {
        seen = systemSeenBy(context);
        return toolTurn(model, ["browser_navigate", { url }, "c1"]);
      }) as never,
      toolTurn(model, ["browser_take_screenshot", {}, "c2"]),
      ((context: Context) => {
        shot = /\((\.browser\/page-[^)]+\.png)\)/.exec(resultsOf(context).at(-1)?.text ?? "")?.[1] ?? "";
        return toolTurn(model, ["read", { path: shot }, "c3"]);
      }) as never,
      ((context: Context) => {
        last = context.messages.at(-1);
        duringRun = psLines().filter((line) => line.includes(join(box.root, PROJECT, ".browser")));
        return model.ai.fauxAssistantMessage("vi a pagina");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment() }));

    expect(finished.status).toBe("succeeded");
    // As tools do navegador chegam pelo workspace (o box); o worker nao tem servidor `playwright`.
    expect(seen?.tools).toEqual(expect.arrayContaining(["browser_navigate", "browser_take_screenshot", "browser_snapshot", "read"]));
    expect(seen?.tools.filter((name) => name.includes("playwright"))).toEqual([]);
    expect(shot).toMatch(/^\.browser\/page-.+\.png$/);
    expect(existsSync(join(box.root, PROJECT, shot))).toBe(true);
    expect(last?.role).toBe("toolResult");
    expect(last?.content.some((block) => block.type === "image")).toBe(true);
    // O navegador roda no box, na pasta do projeto, enquanto a execucao esta no ar, e acaba com ela (o release do worker).
    expect(duringRun.length).toBeGreaterThan(0);
    await waitFor(() => psLines().every((line) => !line.includes(join(box.root, PROJECT, ".browser"))));
  }, 60_000);

  it("o codemode chama as tools do box: bash passa pela trava do box e `$keep` grava no workspace", async () => {
    const model = await createFauxModel();
    let results: ReturnType<typeof resultsOf> = [];
    const code = [
      'const out = await tools.bash({ command: "echo dentro-do-box" });',
      'const path = await $keep("saida", out);',
      'try { await tools.bash({ command: "sudo ls" }); } catch (error) { text("recusado: " + error.message); }',
      "return path;",
    ].join("\n");
    model.faux.setResponses([
      toolTurn(model, ["codemode", { code }, "cm-1"]),
      ((context: Context) => {
        results = resultsOf(context);
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: USER, projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment() }));

    expect(finished.status).toBe("succeeded");
    expect(results[0]?.isError).toBe(false);
    expect(results[0]?.text).toContain("recusado:");
    expect(results[0]?.text).toContain("- #1 bash");
    expect(results[0]?.text).toContain("- #3 bash");
    expect(readFileSync(join(box.root, PROJECT, ".codemode/cm-1/saida-1.txt"), "utf8")).toContain("dentro-do-box");
  });
});
