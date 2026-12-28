import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { MachineModelReport } from "@repo/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Folders, foldersAt, readJson } from "./files";
import { type Config, serve, type ServiceOptions, UnpairedError } from "./service";
import { FakeCandeia, fakeEngine, fileServer, modelOf, temporaryFolder } from "./testing/fakes";

const KEY = "chave-deste-computador";
const MODEL_FILE = randomBytes(200_000);
const MODEL = modelOf(MODEL_FILE);
const waitFor = (check: () => void) => vi.waitFor(check, { timeout: 8000, interval: 10 });

describe("o programa ligado (ADR 0100)", () => {
  let folder: Awaited<ReturnType<typeof temporaryFolder>>;
  let folders: Folders;
  let candeia: FakeCandeia;
  let files: Awaited<ReturnType<typeof fileServer>>;
  let config: Config;
  let options: Omit<ServiceOptions, "signal">;
  let running: { stop: () => Promise<void> }[];

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    folder = await temporaryFolder();
    folders = foldersAt(join(folder.path, "dados"));
    const machineId = randomUUID();
    candeia = await FakeCandeia.start(KEY, machineId);
    files = await fileServer(MODEL_FILE);
    config = { gateway: candeia.url, key: KEY, machineId, name: "oficina (modelos)" };
    options = { version: "1.2.3", heartbeatMs: 200, soonMs: 5, progressMs: 20, retryMs: 10, engine: await fakeEngine(folder.path), download: { insecure: true, retryMs: 5 }, urlOf: () => files.url };
    running = [];
  });
  afterEach(async () => {
    for (const program of running) await program.stop();
    await candeia.close();
    await files.close();
    await folder.remove();
    vi.restoreAllMocks();
  });

  const start = () => {
    const abort = new AbortController();
    const done = serve(folders, config, { ...options, signal: abort.signal });
    done.catch(() => {});
    const program = {
      done,
      stop: async () => {
        abort.abort();
        await done.catch(() => {});
      },
    };
    running.push(program);
    return program;
  };
  const reported = (): MachineModelReport | undefined => candeia.last?.models?.find(({ id }) => id === MODEL.id);
  const modelFile = () => join(folders.models, MODEL.id, "model.gguf");
  let requestId = 0;
  const ask = (action: "download" | "stop" | "delete") => {
    requestId += 1;
    candeia.requests.push({ id: requestId, modelId: MODEL.id, action, model: action === "download" ? MODEL : null });
  };
  const downloaded = async () => {
    ask("download");
    await waitFor(() => expect(reported()?.state).toBe("ready"));
  };
  let orderId = 0;
  const say = (message: string, sessionId: string, resume = false) => {
    orderId += 1;
    const turnId = randomUUID();
    candeia.order({ id: orderId, kind: "turn", turnId, sessionId, modelId: MODEL.id, message, projectId: "geral", resume });
    return turnId;
  };
  const told = (turnId: string) => candeia.turns.flatMap(({ report }) => report.turns).filter(({ id }) => id === turnId);

  it("relata os modelos sugeridos, sem nada baixado, e só o que o contrato aceita", async () => {
    start();
    await waitFor(() => expect(candeia.last).toBeDefined());
    expect(candeia.last).toMatchObject({ name: "oficina (modelos)", os: "linux", appVersion: "1.2.3", programs: [], handledRequestId: 0 });
    expect(candeia.last?.models?.length).toBeGreaterThan(10);
    expect(new Set(candeia.last?.models?.map(({ state }) => state))).toEqual(new Set(["available"]));
    expect(JSON.stringify(candeia.last)).not.toContain(folder.path);
  });

  it("só pede as ordens depois do primeiro relato, quando o servidor já conhece o computador", async () => {
    start();
    await downloaded();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("baixa o modelo pedido de longe, responde com ele e lembra da conversa", async () => {
    start();
    await downloaded();
    expect((await stat(modelFile())).size).toBe(MODEL.bytes);
    expect(reported()).toMatchObject({ name: "pequeno 1b", company: "Ollama", downloadedBytes: null, failure: null });

    const session = randomUUID();
    const first = say("bom dia", session);
    await waitFor(() => expect(told(first).at(-1)).toMatchObject({ status: "completed", answer: "Ouvi: bom dia (1)", model: "pequeno 1b", usage: { inputTokens: 7, outputTokens: 3 } }));
    // O servidor manda so a mensagem nova: as outras duas sairam do historico deste computador.
    const second = say("e agora", session, true);
    await waitFor(() => expect(told(second).at(-1)).toMatchObject({ status: "completed", answer: "Ouvi: e agora (3)" }));
    expect(candeia.turns.every(({ sessionId, report }) => sessionId === session && report.machineId === config.machineId)).toBe(true);
  });

  it("apagar tira o arquivo do disco e o modelo do Ollama da lista", async () => {
    start();
    await downloaded();
    ask("delete");
    await waitFor(() => expect(reported()).toBeUndefined());
    expect(existsSync(join(folders.models, MODEL.id))).toBe(false);
  });

  it("não apaga o modelo que está respondendo, e parar a resposta guarda o que ele já escreveu", async () => {
    start();
    await downloaded();
    const turnId = say("devagar", randomUUID());
    await waitFor(() => expect(told(turnId).at(-1)).toMatchObject({ status: "running", answer: "Ouvi: " }));
    ask("delete");
    await waitFor(() => expect(reported()).toMatchObject({ state: "ready", failure: "in_use" }));
    expect(existsSync(modelFile())).toBe(true);

    orderId += 1;
    candeia.order({ id: orderId, kind: "stop", turnId, sessionId: candeia.turns[0]?.sessionId ?? "" });
    await waitFor(() => expect(told(turnId).at(-1)).toMatchObject({ status: "cancelled", answer: "Ouvi: " }));
  });

  it("o modelo que cai diz por quê, e o seguinte abre de novo", async () => {
    start();
    await downloaded();
    const broken = say("cai", randomUUID());
    await waitFor(() => expect(told(broken).at(-1)).toMatchObject({ status: "failed", answer: expect.stringContaining("sem memória") }));
    const next = say("voltou?", randomUUID());
    await waitFor(() => expect(told(next).at(-1)?.status).toBe("completed"));
  });

  it("uma conversa que não está neste computador não é continuada", async () => {
    start();
    await downloaded();
    const turnId = say("continue", randomUUID(), true);
    await waitFor(() => expect(told(turnId).at(-1)).toMatchObject({ status: "failed", answer: expect.stringContaining("não está neste computador") }));
  });

  it("religado, continua o download de onde parou e não repete um pedido já cumprido", async () => {
    await files.close();
    files = await fileServer(MODEL_FILE, { firstBytes: 150_000 });
    const before = start();
    ask("download");
    await waitFor(() => expect(reported()).toMatchObject({ state: "downloading", downloadedBytes: 150_000 }));
    await before.stop();
    expect(await readJson(folders.state)).toEqual({ handledRequestId: requestId });

    files.release();
    start();
    await waitFor(() => expect(reported()?.state).toBe("ready"));
    expect(files.ranges).toEqual([undefined, "bytes=150000-"]);
  });

  it("baixa o modelo que ele mesmo relatou quando o pedido não diz o arquivo", async () => {
    await files.close();
    files = await fileServer(MODEL_FILE, { firstBytes: 150_000 });
    start();
    ask("download");
    await waitFor(() => expect(reported()).toMatchObject({ state: "downloading", downloadedBytes: 150_000 }));
    ask("stop");
    await waitFor(() => expect(reported()?.state).toBe("available"));

    files.release();
    requestId += 1;
    candeia.requests.push({ id: requestId, modelId: MODEL.id, action: "download", model: null });
    await waitFor(() => expect(reported()?.state).toBe("ready"));
  });

  it("o turno que o desligamento cortou é contado como interrompido quando o programa volta", async () => {
    const before = start();
    await downloaded();
    const turnId = say("devagar", randomUUID());
    await waitFor(() => expect(told(turnId).at(-1)?.status).toBe("running"));
    await before.stop();
    start();
    await waitFor(() => expect(["interrupted", "failed"]).toContain(told(turnId).at(-1)?.status));
  });

  it("a chave recusada por um instante não derruba o programa; a recusada de vez, sim", async () => {
    options.refusedMs = 300;
    const program = start();
    await waitFor(() => expect(candeia.last).toBeDefined());
    candeia.refuse = true;
    await new Promise((resolve) => setTimeout(resolve, 60));
    candeia.refuse = false;
    const seen = candeia.reports.length;
    await waitFor(() => expect(candeia.reports.length).toBeGreaterThan(seen));
    candeia.refuse = true;
    await expect(program.done).rejects.toBeInstanceOf(UnpairedError);
  });

  it("as conversas e a chave ficam só para o dono do computador", async () => {
    start();
    await downloaded();
    const session = randomUUID();
    const turnId = say("segredo", session);
    await waitFor(() => expect(told(turnId).at(-1)?.status).toBe("completed"));
    expect((await stat(join(folders.chats, `${session}.json`))).mode & 0o077).toBe(0);
    expect((await stat(folders.chats)).mode & 0o077).toBe(0);
  });
});
