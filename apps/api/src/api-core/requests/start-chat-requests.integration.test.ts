import { requestSchema } from "@repo/contracts/schemas";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ForbiddenError, NotFoundError } from "../../common/http-errors";
import { ChatCreationKit, WORK } from "./testing/chat-creation-kit";

/** A criacao do chat (`POST /api/requests` e `/model`) sobre um `agents.db` de verdade: o que o worker encontra la. */
let kit: ChatCreationKit;
const actor = { userId: "u1" };
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } as const;
const claude = { provider: "claude_code", model: "default", effort: "medium" } as const;

beforeEach(() => {
  kit = new ChatCreationKit();
});
afterEach(() => kit.close());

const payloadOf = async (runId: string) => (await kit.store.runs.get(runId))?.payload;

describe("start (POST /api/requests, rota por passos)", () => {
  test("sem sessao nasce a conversa de chat: o requestId e o dela, o turno e um chat-turn com o texto cru, o contexto e o modelo", async () => {
    const id = await kit.starts.start(
      { userId: "u1", text: "fallback: o que tenho amanha?", context: { screen: "agenda" }, clientMessageId: "m1", model: haiku }, actor,
    );

    const conversation = await kit.store.conversations.get(id, "u1");
    expect(conversation).toMatchObject({ kind: "chat", title: null, projectId: null, meta: { model: haiku } });
    const [turn] = await kit.store.runs.list("u1", {});
    expect(turn).toMatchObject({ kind: "chat-turn", conversationId: id });
    expect(await payloadOf(turn?.id ?? "")).toEqual({
      text: "fallback: o que tenho amanha?", route: "steps", context: { screen: "agenda" }, model: haiku,
    });
  });

  test("o Claude Code da assinatura so conversa: nos passos a escolha nao fica no turno nem na conversa", async () => {
    const id = await kit.starts.start({ userId: "u1", text: "oi", model: claude }, actor);

    const [turn] = await kit.store.runs.list("u1", {});
    expect(await payloadOf(turn?.id ?? "")).toEqual({ text: "oi", route: "steps" });
    expect((await kit.store.conversations.get(id, "u1"))?.meta).toEqual({});
  });

  test("com a sessao acrescenta o turno a conversa e responde o mesmo id; o modelo trocado passa a valer", async () => {
    const id = await kit.starts.start({ userId: "u1", text: "oi", clientMessageId: "m1", model: haiku }, actor);

    const again = await kit.starts.start(
      { userId: "u1", text: "e agora?", sessionId: id, clientMessageId: "m2", model: { ...haiku, effort: "max" } }, actor,
    );

    expect(again).toBe(id);
    const turns = await kit.store.runs.list("u1", {});
    expect(turns).toHaveLength(2);
    expect((await Promise.all(turns.map((turn) => payloadOf(turn.id)))).map((payload) => (payload as { model?: unknown }).model)).toEqual([{ ...haiku, effort: "max" }, haiku]);
  });

  test("repetir o clientMessageId devolve o mesmo pedido: uma conversa e um turno so, com ou sem sessao", async () => {
    const first = await kit.starts.start({ userId: "u1", text: "oi", clientMessageId: "m1" }, actor);
    expect(await kit.starts.start({ userId: "u1", text: "oi", clientMessageId: "m1" }, actor)).toBe(first);

    expect(await kit.starts.start({ userId: "u1", text: "e agora?", sessionId: first, clientMessageId: "m2" }, actor)).toBe(first);
    expect(await kit.starts.start({ userId: "u1", text: "e agora?", sessionId: first, clientMessageId: "m2" }, actor)).toBe(first);

    expect(await kit.store.conversations.list("u1")).toHaveLength(1);
    expect(await kit.store.runs.list("u1", {})).toHaveLength(2);
  });

  test("sem clientMessageId cada mensagem e um turno novo", async () => {
    const first = await kit.starts.start({ userId: "u1", text: "oi" }, actor);
    await kit.starts.start({ userId: "u1", text: "oi", sessionId: first }, actor);
    await kit.starts.start({ userId: "u1", text: "oi", sessionId: first }, actor);

    expect(await kit.store.runs.list("u1", {})).toHaveLength(3);
  });

  test("com um turno aberto a mensagem so entra na fila: o job espera atras do aberto (um por vez, na ordem)", async () => {
    const id = await kit.starts.start({ userId: "u1", text: "um", clientMessageId: "m1" }, actor);
    await kit.starts.start({ userId: "u1", text: "dois", sessionId: id, clientMessageId: "m2" }, actor);

    const claimed = await kit.worker().jobs.claim(["chat-turn"], 10);

    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.concurrencyKey).toBe(id);
    expect(await payloadOf(claimed[0]?.runId ?? "")).toMatchObject({ text: "um" });
  });

  test("o projeto do pedido vale sobre o da conversa e precisa ser do usuario", async () => {
    const id = await kit.starts.start({ userId: "u1", text: "oi", projectId: WORK.id }, actor);
    expect((await kit.store.conversations.get(id, "u1"))?.projectId).toBe(WORK.id);

    const other = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
    await expect(kit.starts.start({ userId: "u1", text: "oi", projectId: other }, actor)).rejects.toThrow("Project not found");
    await expect(kit.starts.start({ userId: "u1", text: "oi", sessionId: id, projectId: other }, actor)).rejects.toThrow("Project not found");
  });

  test("outro usuario no corpo e 403; sessao que nao e do usuario, que nao existe ou que e local e 404", async () => {
    await expect(kit.starts.start({ userId: "u2", text: "oi" }, actor)).rejects.toBeInstanceOf(ForbiddenError);

    const theirs = await kit.starts.start({ userId: "u2", text: "oi" }, { userId: "u2" });
    const { conversation: local } = await kit.store.conversations.create({ userId: "u1", kind: "local", externalKey: "s1" });
    for (const sessionId of [theirs, "01ARZ3NDEKTSV4RRFFQ69G5FAX", local.id]) {
      await expect(kit.starts.start({ userId: "u1", text: "oi", sessionId }, actor)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect(await kit.store.runs.list("u1", {})).toEqual([]);
  });

  test("a sessao que e uma execucao avulsa (voz, edicao) abre uma conversa nova ligada a ela", async () => {
    const { run } = await kit.store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "comprei pao" } });

    const id = await kit.starts.start({ userId: "u1", text: "oi", sessionId: run.id }, actor);

    expect(id).not.toBe(run.id);
    expect((await kit.store.conversations.get(id, "u1"))?.meta).toMatchObject({ sessionId: run.id });
  });

  test("o pedido devolve a conversa pelo modelo de leitura, no contrato dos clientes", async () => {
    const id = await kit.starts.start({ userId: "u1", text: "oi", clientMessageId: "m1", model: haiku }, actor);

    const found = await kit.readModel.get("u1", id);

    expect(found.found && requestSchema.parse(found.request)).toMatchObject({
      id, kind: "chat", route: "steps", status: "queued", model: haiku, turns: [{ route: "steps", status: "queued", text: "oi" }],
    });
  });
});

describe("startModel (POST /api/requests/model)", () => {
  test("a conversa nasce com a rota model e o modelo escolhido, e a resposta e o pedido completo (RequestDto)", async () => {
    const dto = await kit.starts.startModel({ userId: "u1", text: "oi", clientMessageId: "m1", model: haiku }, actor);

    expect(requestSchema.parse(dto)).toEqual(dto);
    expect(dto).toMatchObject({ kind: "chat", route: "model", status: "queued", model: haiku, turns: [{ route: "model", text: "oi", status: "queued" }] });
    const [turn] = await kit.store.runs.list("u1", {});
    expect(await payloadOf(turn?.id ?? "")).toEqual({ text: "oi", route: "model", model: haiku });
  });

  test("o Claude Code fica na escolha do modo modelo", async () => {
    const dto = await kit.starts.startModel({ userId: "u1", text: "oi", clientMessageId: "m1", model: claude }, actor);

    expect(dto.model).toEqual(claude);
  });

  test("o modelo trocado vale dali em diante na conversa; repetir o clientMessageId nao cria outro turno nem volta atras", async () => {
    const first = await kit.starts.startModel({ userId: "u1", text: "oi", clientMessageId: "m1", model: haiku }, actor);
    const second = await kit.starts.startModel({ userId: "u1", text: "e agora?", sessionId: first.id, clientMessageId: "m2", model: { ...haiku, model: "claude-opus-5-5" } }, actor);
    const retry = await kit.starts.startModel({ userId: "u1", text: "e agora?", sessionId: first.id, clientMessageId: "m2", model: haiku }, actor);

    expect(second.id).toBe(first.id);
    expect(retry.turns).toHaveLength(2);
    expect(second.turns?.map((turn) => turn.text)).toEqual(["oi", "e agora?"]);
    const payloads = await Promise.all((await kit.store.runs.list("u1", {})).map((run) => payloadOf(run.id)));
    const opus = { ...haiku, model: "claude-opus-5-5" };
    expect(payloads.map((payload) => (payload as { model: unknown }).model)).toEqual([opus, haiku]);
    expect((await kit.store.conversations.get(first.id, "u1"))?.meta.model).toEqual(opus);
  });

  test("so o dono pode: o dono dado pela rota e o unico usuario que fala com o modelo", async () => {
    await expect(kit.starts.startModel({ userId: "u1", text: "oi", clientMessageId: "m1", model: haiku }, actor, "owner-1")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(kit.starts.startModel({ userId: "u2", text: "oi", clientMessageId: "m1", model: haiku }, actor)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await kit.store.conversations.list("u1")).toEqual([]);
  });

  test("a sessao precisa ser uma conversa do usuario", async () => {
    await expect(kit.starts.startModel({ userId: "u1", text: "oi", clientMessageId: "m1", model: haiku, sessionId: "01ARZ3NDEKTSV4RRFFQ69G5FAX" }, actor)).rejects.toBeInstanceOf(NotFoundError);
  });
});
