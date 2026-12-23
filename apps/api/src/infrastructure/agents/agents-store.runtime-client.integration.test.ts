import { sanitizeEntries } from "@repo/sanitizer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AgentsStoreRuntimeClient } from "./agents-store.runtime-client";

/** O cliente do runtime sobre o `agents.db` de verdade: a API cria, o worker (outra conexao) pega e escreve o log. */
let dir: string;
let path: string;
const opened: AgentsStore[] = [];
const open = (options: { leaseMs?: number; cancelPollMs?: number } = {}): AgentsStore => {
  const store = new AgentsStore(openUpToDateAgentsDatabase(path), options);
  opened.push(store);
  return store;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "api-agents-client-"));
  path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
});
afterEach(() => {
  for (const store of opened.splice(0)) store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("AgentsStoreRuntimeClient", () => {
  test("cria a execucao do agente geral com o pedido e o projeto, e so o dono a le", async () => {
    const client = new AgentsStoreRuntimeClient(open());

    const run = await client.createRun({ userId: "u1", prompt: "organize a semana", projectId: "p1" });

    expect(run).toMatchObject({ userId: "u1", kind: "general-agent", status: "queued", prompt: "organize a semana", projectId: "p1" });
    expect(await client.getRun("u1", run.id)).toMatchObject({ id: run.id, prompt: "organize a semana" });
    expect(await client.getRun("u2", run.id)).toBeUndefined();
  });

  test("lista as execucoes do usuario, com o filtro opcional por projeto", async () => {
    const client = new AgentsStoreRuntimeClient(open());
    const inProject = await client.createRun({ userId: "u1", prompt: "a", projectId: "p1" });
    const loose = await client.createRun({ userId: "u1", prompt: "b" });
    await client.createRun({ userId: "u2", prompt: "c", projectId: "p1" });

    expect((await client.listRuns("u1", {})).map((run) => run.id)).toEqual([loose.id, inProject.id]);
    expect((await client.listRuns("u1", { projectId: "p1" })).map((run) => run.id)).toEqual([inProject.id]);
  });

  test("cancelar uma execucao que espera para na hora; uma que roda so e pedida, com a latencia da consulta do cancelamento, e nao a do lease", async () => {
    const api = open({ leaseMs: 60_000, cancelPollMs: 750 });
    const worker = open({ leaseMs: 60_000, cancelPollMs: 750 });
    const client = new AgentsStoreRuntimeClient(api);
    const claimed = await client.createRun({ userId: "u1", prompt: "a" });
    const waiting = await client.createRun({ userId: "u1", prompt: "b" });
    // O claim pega o job mais antigo: `claimed` passa a rodar no worker, e `waiting` ainda espera na fila.
    await worker.jobs.claim(["general-agent"], 1);

    expect(await client.cancelRun("u1", claimed.id)).toEqual({ outcome: "requested", maxLatencyMs: 750 });
    expect(await client.cancelRun("u1", waiting.id)).toEqual({ outcome: "cancelled", maxLatencyMs: 0 });
    expect((await client.getRun("u1", waiting.id))?.status).toBe("cancelled");
    expect(await client.cancelRun("u1", waiting.id)).toEqual({ outcome: "finished", maxLatencyMs: 0 });
    expect(await client.cancelRun("u2", claimed.id)).toBeUndefined();
  });

  test("as atualizacoes saem do log por cursor, sem o prompt do sistema, e a pagina diz se acabou o que havia", async () => {
    const store = open();
    const client = new AgentsStoreRuntimeClient(store);
    const run = await client.createRun({ userId: "u1", prompt: "oi" });
    await store.log.append(run.id, sanitizeEntries([
      { type: "message", payload: { message: { role: "system", content: "segredo do prompt" } } },
      { type: "message", payload: { message: { role: "user", content: [{ type: "text", text: "oi" }] } } },
      { type: "text", payload: { delta: "ola" } },
      {
        type: "message",
        payload: {
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "Crio a tarefa sem data.", thinkingSignature: "assinatura" },
              { type: "toolCall", id: "c1", name: "create_task", arguments: {} },
            ],
          },
        },
      },
      { type: "tool.started", payload: { toolCallId: "c1", name: "create_task" } },
    ]));

    const all = await client.readUpdates("u1", run.id, 0, 100);

    expect(all.drained).toBe(true);
    expect(all.cursor).toBe(6);
    expect(all.updates.map((update) => [update.seq, update.type])).toEqual([
      [1, "run.queued"],
      [3, "message"],
      [4, "text"],
      [5, "message"],
      [6, "tool.started"],
    ]);
    expect(all.updates[1]?.data).toEqual({ role: "user", text: "oi" });
    expect(all.updates[3]?.data).toEqual({
      role: "assistant",
      text: "",
      thinking: "Crio a tarefa sem data.",
      toolCalls: [{ id: "c1", name: "create_task" }],
    });
    expect(JSON.stringify(all.updates)).not.toContain("assinatura");
    expect(JSON.stringify(all.updates)).not.toContain("segredo do prompt");

    // O cursor avanca mesmo sobre uma linha escondida: o proximo pedido nao a le de novo.
    const skipHidden = await client.readUpdates("u1", run.id, 1, 1);
    expect(skipHidden.updates).toEqual([]);
    expect(skipHidden.cursor).toBe(2);
    expect(skipHidden.drained).toBe(false);
    // O log de uma execucao de outro usuario nao existe.
    expect((await client.readUpdates("u2", run.id, 0, 100)).updates).toEqual([]);
  });

  test("a compactacao sai so com os tamanhos: o resumo fica no log, de onde a retomada o le", async () => {
    const store = open();
    const client = new AgentsStoreRuntimeClient(store);
    const run = await client.createRun({ userId: "u1", prompt: "oi" });
    await store.log.append(run.id, sanitizeEntries([
      { type: "compaction", payload: { seq: 6, summary: "SEGREDO DO RESUMO", firstKeptSeq: 4, tokensBefore: 120000, tokensAfter: 24000, trigger: "auto" } },
    ]));

    const { updates } = await client.readUpdates("u1", run.id, 0, 100);

    expect(updates.at(-1)).toMatchObject({ type: "compaction", data: { tokensBefore: 120000, tokensAfter: 24000, trigger: "auto" } });
    expect(updates.at(-1)?.data).toEqual({ tokensBefore: 120000, tokensAfter: 24000, trigger: "auto" });
    expect(JSON.stringify(updates)).not.toContain("SEGREDO DO RESUMO");
    // A retomada, que le o log do runtime e nao a API, continua achando o resumo.
    expect(await store.log.lastCompaction(run.id)).toMatchObject({ summary: "SEGREDO DO RESUMO", firstKeptSeq: 4 });
  });

  test("a execucao traz a fase, a conversa e os metadados; uma solta nasce sem fase, sem conversa e sem metadados", async () => {
    const client = new AgentsStoreRuntimeClient(open());

    const run = await client.createRun({ userId: "u1", prompt: "oi" });

    expect(run).toMatchObject({ phase: null, conversationId: null, meta: {} });
  });

  test("o turno do chat e a execucao com texto no lugar de prompt trazem o pedido da pessoa: o historico das execucoes nao os chama so de 'Execucao'", async () => {
    const store = open();
    const client = new AgentsStoreRuntimeClient(store);
    const { conversation } = await store.conversations.create({ userId: "u1" });

    const { run: turn } = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t-1", payload: { text: "Qual e o plano da semana?", route: "steps" } });
    const { run: standalone } = await store.enqueueRun({ userId: "u1", kind: "save-content", payload: { url: "https://exemplo.com" } });

    expect(await client.getRun("u1", turn.id)).toMatchObject({ prompt: "Qual e o plano da semana?" });
    expect(await client.getRun("u1", standalone.id)).toMatchObject({ prompt: "" });
  });

  describe("turnos de uma conversa", () => {
    const chat = async (store: AgentsStore, userId: string, extra: { projectId?: string; kind?: "chat" | "local" } = {}) =>
      (await store.conversations.create({ userId, ...extra })).conversation;

    test("o turno e uma execucao do mesmo tipo, ligada a conversa, com o projeto dela, e a conversa e tocada", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);
      const conversation = await chat(store, "u1", { projectId: "p1" });

      const turn = await client.createTurn({ userId: "u1", conversationId: conversation.id, prompt: "e agora?" });

      expect(turn).toMatchObject({ kind: "general-agent", status: "queued", prompt: "e agora?", projectId: "p1", conversationId: conversation.id });
      expect((await store.conversations.get(conversation.id, "u1"))?.updatedAt.getTime()).toBeGreaterThanOrEqual(conversation.updatedAt.getTime());
      expect((await client.listRuns("u1", {})).map((run) => run.id)).toEqual([turn?.id]);
    });

    test("a mesma chave de idempotencia devolve o mesmo turno, e nao um segundo", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);
      const conversation = await chat(store, "u1");

      const first = await client.createTurn({ userId: "u1", conversationId: conversation.id, prompt: "a", idempotencyKey: "msg-1" });
      const again = await client.createTurn({ userId: "u1", conversationId: conversation.id, prompt: "a", idempotencyKey: "msg-1" });
      const other = await client.createTurn({ userId: "u1", conversationId: conversation.id, prompt: "b", idempotencyKey: "msg-2" });
      // Sem chave, cada pedido e um turno novo.
      const keyless = await client.createTurn({ userId: "u1", conversationId: conversation.id, prompt: "c" });
      const keylessAgain = await client.createTurn({ userId: "u1", conversationId: conversation.id, prompt: "c" });

      expect(again?.id).toBe(first?.id);
      expect(new Set([first?.id, other?.id, keyless?.id, keylessAgain?.id]).size).toBe(4);
      expect(await client.listRuns("u1", {})).toHaveLength(4);
    });

    test("os turnos de uma conversa rodam um por vez, na ordem; os de conversas diferentes, juntos", async () => {
      const store = open();
      const worker = open();
      const client = new AgentsStoreRuntimeClient(store);
      const one = await chat(store, "u1");
      const two = await chat(store, "u1");
      const first = await client.createTurn({ userId: "u1", conversationId: one.id, prompt: "1", idempotencyKey: "k1" });
      const second = await client.createTurn({ userId: "u1", conversationId: one.id, prompt: "2", idempotencyKey: "k2" });
      const elsewhere = await client.createTurn({ userId: "u1", conversationId: two.id, prompt: "3", idempotencyKey: "k3" });

      const claimed = await worker.jobs.claim(["general-agent"], 10);

      expect(claimed.map((job) => job.runId).sort()).toEqual([first?.id, elsewhere?.id].sort());
      const [firstJob] = claimed.filter((job) => job.runId === first?.id);
      await worker.jobs.complete({ jobId: firstJob?.id ?? "", fencingToken: firstJob?.fencingToken ?? 0 }, { status: "succeeded" });
      expect((await worker.jobs.claim(["general-agent"], 10)).map((job) => job.runId)).toEqual([second?.id]);
    });

    test("a conversa que nao existe, a de outro usuario e a local nao existem para quem pede", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);
      const mine = await chat(store, "u1");
      const theirs = await chat(store, "u2");
      const local = await chat(store, "u1", { kind: "local" });

      expect(await client.createTurn({ userId: "u1", conversationId: "nao-existe", prompt: "x" })).toBeUndefined();
      expect(await client.createTurn({ userId: "u1", conversationId: theirs.id, prompt: "x" })).toBeUndefined();
      expect(await client.getConversation("u1", mine.id)).toMatchObject({ id: mine.id, kind: "chat", projectId: null });
      expect(await client.getConversation("u1", theirs.id)).toBeUndefined();
      expect(await client.getConversation("u1", local.id)).toMatchObject({ kind: "local" });
      expect(await client.listRuns("u2", {})).toEqual([]);
    });
  });

  describe("turnos de conversa (chat-turn)", () => {
    const payload = (text: string) => ({ text, route: "steps" as const });

    test("sem conversa nasce uma conversa de chat com o turno chat-turn, o projeto e os metadados dela, e o turno e o primeiro da fila", async () => {
      const store = open();
      const worker = open();
      const client = new AgentsStoreRuntimeClient(store);

      const turn = await client.createConversationTurn({
        userId: "u1", turnId: "m1", conversationKey: "m1", projectId: "p1", payload: payload("oi"),
        conversationMeta: { model: { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } },
      });

      expect(turn).toMatchObject({ created: true, run: { kind: "chat-turn", status: "queued", userId: "u1", projectId: "p1" } });
      expect(turn?.run.conversationId).toBe(turn?.conversationId);
      expect(await store.runs.get(turn?.run.id ?? "")).toMatchObject({ payload: payload("oi") });
      expect(await client.getConversation("u1", turn?.conversationId ?? "")).toMatchObject({
        kind: "chat", projectId: "p1", meta: { model: { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } },
      });
      const [job] = await worker.jobs.claim(["chat-turn"], 10);
      expect(job).toMatchObject({ runId: turn?.run.id, concurrencyKey: turn?.conversationId });
    });

    test("repetir a mesma mensagem nova devolve a mesma conversa e o mesmo turno, sem uma segunda conversa", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);

      const first = await client.createConversationTurn({ userId: "u1", turnId: "m1", conversationKey: "m1", payload: payload("oi") });
      const again = await client.createConversationTurn({ userId: "u1", turnId: "m1", conversationKey: "m1", payload: payload("oi") });

      expect(again).toMatchObject({ created: false, conversationId: first?.conversationId, run: { id: first?.run.id } });
      expect(await store.conversations.list("u1")).toHaveLength(1);
      expect(await store.runs.list("u1", {})).toHaveLength(1);
    });

    test("com a conversa, entra como o proximo turno dela atras do aberto; um projeto no pedido vale sobre o da conversa", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);
      const first = await client.createConversationTurn({ userId: "u1", turnId: "m1", conversationKey: "m1", projectId: "p1", payload: payload("oi") });
      const conversationId = first?.conversationId ?? "";

      const second = await client.createConversationTurn({ userId: "u1", conversationId, turnId: "m2", projectId: "p2", payload: payload("e agora?") });
      const keeps = await client.createConversationTurn({ userId: "u1", conversationId, turnId: "m3", payload: payload("outra") });

      expect(second).toMatchObject({ created: true, conversationId, run: { conversationId, projectId: "p2" } });
      expect(keeps?.run.projectId).toBe("p2");
      expect((await client.getConversation("u1", conversationId))?.projectId).toBe("p2");
      expect(await store.conversations.list("u1")).toHaveLength(1);
      // Um por vez: so o primeiro sai da fila enquanto ele nao termina.
      const claimed = await open().jobs.claim(["chat-turn"], 10);
      expect(claimed.map((job) => job.runId)).toEqual([first?.run.id]);
    });

    test("a conversa que nao existe e a de outro usuario nao existem: nada e criado", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);
      const theirs = await client.createConversationTurn({ userId: "u2", turnId: "x1", conversationKey: "x1", payload: payload("oi") });

      expect(await client.createConversationTurn({ userId: "u1", conversationId: "nao-existe", turnId: "m1", payload: payload("oi") })).toBeUndefined();
      expect(await client.createConversationTurn({ userId: "u1", conversationId: theirs?.conversationId ?? "", turnId: "m1", payload: payload("oi") })).toBeUndefined();
      expect(await store.runs.list("u1", {})).toEqual([]);
    });
  });

  describe("metadados", () => {
    test("grava metadados numa execucao que acabou, so do dono, e os mescla; a situacao e a da thread, nao a do meta", async () => {
      const store = open();
      const client = new AgentsStoreRuntimeClient(store);
      const run = await client.createRun({ userId: "u1", prompt: "a" });
      await store.runs.setMeta(run.id, { title: "Tinta" });
      await client.cancelRun("u1", run.id);

      const updated = await client.setRunMeta("u1", run.id, { url: "https://example.com/a" });

      expect(updated).toMatchObject({ id: run.id, status: "cancelled", meta: { title: "Tinta", url: "https://example.com/a" } });
      // A execucao terminada traz a situacao da thread na linguagem antiga: a thread nasce em Aguardando revisao (ADR 0045).
      expect((await client.getRun("u1", run.id))?.meta).toEqual({ title: "Tinta", url: "https://example.com/a", situation: "to_review" });
      expect(await client.setRunMeta("u2", run.id, { url: "https://example.com/b" })).toBeUndefined();
      expect(await client.setRunMeta("u1", "nao-existe", { url: "https://example.com/b" })).toBeUndefined();
      await store.threads.setSituation(run.threadId, "reserved", "u1");
      expect((await client.getRun("u1", run.id))?.meta.situation).toBe("bookmarked");
    });
  });
});
