import { requestSchema } from "@repo/contracts/schemas";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ForbiddenError } from "../../common/http-errors";
import { InvalidInputError } from "../agent/errors/agent.errors";
import { KNOWN_FILE, StandaloneCreationKit, WORK } from "./testing/standalone-creation-kit";

/** A criacao das execucoes avulsas (`edit`, `voice`, `edit-request`) sobre um `agents.db` de verdade: o que o worker encontra la. */
let kit: StandaloneCreationKit;
const owner = { userId: "owner-1" };
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } as const;
const claude = { provider: "claude_code", model: "default", effort: "medium" } as const;
const editBody = { userId: "owner-1", text: "mude para 19h", entityType: "task", entityId: "t1" } as const;
const runOf = async (id: string) => (await kit.store.runs.get(id)) ?? (() => { throw new Error(`run ${id} not found`); })();
const jobOf = async (id: string) => (await kit.store.jobs.forRun(id)) ?? (() => { throw new Error(`job of ${id} not found`); })();

beforeEach(() => {
  kit = new StandaloneCreationKit();
  kit.tasks.set("t1", { id: "t1", userId: "owner-1", projectId: WORK.id });
});
afterEach(() => kit.close());

describe("startVoice (POST /api/requests/voice)", () => {
  test("a fala vira uma execucao voice com o texto cru, do usuario, e o requestId e o id dela", async () => {
    const id = await kit.starts.startVoice({ transcript: "comecei a estudar" }, owner);

    expect(await runOf(id)).toMatchObject({ kind: "voice", userId: "owner-1", status: "queued", payload: { transcript: "comecei a estudar" }, conversationId: null });
    expect((await jobOf(id)).kind).toBe("voice");
  });

  test("repetir o clientMessageId devolve o mesmo pedido e uma execucao so; sem ele cada fala e uma execucao nova", async () => {
    const first = await kit.starts.startVoice({ transcript: "a", clientMessageId: "v1" }, owner);
    expect(await kit.starts.startVoice({ transcript: "a", clientMessageId: "v1" }, owner)).toBe(first);
    expect(await kit.store.runs.list("owner-1", {})).toHaveLength(1);

    const second = await kit.starts.startVoice({ transcript: "a" }, owner);
    const third = await kit.starts.startVoice({ transcript: "a" }, owner);
    expect(new Set([first, second, third]).size).toBe(3);
  });

  test("a mesma chave de outro usuario e outra execucao (a chave e por usuario)", async () => {
    const mine = await kit.starts.startVoice({ transcript: "a", clientMessageId: "v1" }, owner);
    const theirs = await kit.starts.startVoice({ transcript: "a", clientMessageId: "v1" }, { userId: "other" });
    expect(theirs).not.toBe(mine);
  });

  test("nao ha regra de uma aberta so: duas falas abertas entram juntas e rodam em paralelo (sem chave de concorrencia)", async () => {
    const a = await kit.starts.startVoice({ transcript: "a" }, owner);
    const b = await kit.starts.startVoice({ transcript: "b" }, owner);

    const claimed = await kit.worker().jobs.claim(["voice"], 10);
    expect(claimed.map((job) => job.runId).sort()).toEqual([a, b].sort());
    expect(claimed.every((job) => job.concurrencyKey === null)).toBe(true);
  });

  test("o pedido aparece como o pedido de voz que GET /api/requests/:id mostra", async () => {
    const id = await kit.starts.startVoice({ transcript: "comecei a estudar" }, owner);

    const found = await kit.readModel.get("owner-1", id);
    if (!found.found) throw new Error("a fala devia existir como pedido");
    expect(requestSchema.safeParse(found.request).success).toBe(true);
    expect(found.request).toMatchObject({ id, kind: "request", route: "voice", status: "queued", text: "comecei a estudar" });
  });
});

describe("startEdit (POST /api/requests/edit)", () => {
  test("a tarefa vira uma execucao entity-edit com texto, tipo e id; o projeto da execucao e o da tarefa", async () => {
    const id = await kit.starts.startEdit({ ...editBody, model: haiku }, owner);

    expect(await runOf(id)).toMatchObject({
      kind: "entity-edit", userId: "owner-1", projectId: WORK.id,
      payload: { text: "mude para 19h", entityType: "task", entityId: "t1", model: haiku },
    });
    const found = await kit.readModel.get("owner-1", id);
    if (!found.found) throw new Error("a edicao devia existir como pedido");
    expect(found.request).toMatchObject({ kind: "request", route: "steps", status: "queued", project: { id: WORK.id } });
  });

  test("o Claude Code da assinatura so conversa: a escolha dele nao fica na execucao", async () => {
    const id = await kit.starts.startEdit({ ...editBody, model: claude }, owner);
    expect((await runOf(id)).payload).toEqual({ text: "mude para 19h", entityType: "task", entityId: "t1" });
  });

  test.each(["artifact", "food_artifact", "sleep_artifact", "training_artifact"] as const)(
    "o alvo %s vira entity-edit, sem projeto (so a tarefa tem)",
    async (entityType) => {
      const id = await kit.starts.startEdit({ ...editBody, entityType, entityId: "a1" }, owner);
      expect(await runOf(id)).toMatchObject({ kind: "entity-edit", projectId: null, payload: { entityType, entityId: "a1" } });
    },
  );

  test("a entidade que nao existe, a de outro usuario e o alimento pendente entram (202): o pedido termina failed no worker, como antes", async () => {
    await expect(kit.starts.startEdit({ ...editBody, entityId: "nao-existe" }, owner)).resolves.toEqual(expect.any(String));
    kit.tasks.set("t2", { id: "t2", userId: "other", projectId: WORK.id });
    const id = await kit.starts.startEdit({ ...editBody, entityId: "t2" }, owner);
    expect((await runOf(id)).projectId).toBeNull();
  });

  test("cada pedido e uma execucao nova (a rota antiga nao tinha chave de idempotencia)", async () => {
    const a = await kit.starts.startEdit(editBody, owner);
    const b = await kit.starts.startEdit(editBody, owner);
    expect(a).not.toBe(b);
  });

  test("so o proprio usuario pede: userId do corpo diferente do ator e 403 e nada entra", async () => {
    await expect(kit.starts.startEdit({ ...editBody, userId: "other" }, owner)).rejects.toThrow(ForbiddenError);
    expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  });

  test("um texto que o contrato do worker nao aceita e 400, e nada entra", async () => {
    await expect(kit.starts.startEdit({ ...editBody, text: "x".repeat(20_001) }, owner)).rejects.toThrow(InvalidInputError);
    expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  });

  describe("skill e agente (so o dono)", () => {
    beforeEach(() => {
      process.env.AGENT_CONFIG_OWNER_USER_ID = "owner-1";
      kit.artifacts.set("s1", { id: "s1", userId: "owner-1", type: "skill", data: { path: KNOWN_FILE, missing: false } });
      kit.artifacts.set("g1", { id: "g1", userId: "owner-1", type: "agent", data: { path: KNOWN_FILE, missing: false } });
    });
    afterEach(() => {
      delete process.env.AGENT_CONFIG_OWNER_USER_ID;
    });

    test.each([
      ["skill_artifact", "s1"],
      ["agent_artifact", "g1"],
    ] as const)("%s vira uma agent-file-edit com o caminho que o artefato aponta e o texto como pedido", async (entityType, entityId) => {
      const id = await kit.starts.startEdit({ ...editBody, entityType, entityId, text: "seja mais curto", model: haiku }, owner);

      expect(await runOf(id)).toMatchObject({ kind: "agent-file-edit", userId: "owner-1", payload: { path: KNOWN_FILE, request: "seja mais curto" } });
      const found = await kit.readModel.get("owner-1", id);
      if (!found.found) throw new Error("a edicao do arquivo devia existir como pedido");
      expect(found.request).toMatchObject({ kind: "request", route: "steps", text: "seja mais curto" });
    });

    test("quem nao e o dono recebe 403 antes de qualquer leitura e nada entra", async () => {
      process.env.AGENT_CONFIG_OWNER_USER_ID = "someone-else";
      await expect(kit.starts.startEdit({ ...editBody, entityType: "skill_artifact", entityId: "s1" }, owner)).rejects.toThrow(ForbiddenError);
      process.env.AGENT_CONFIG_OWNER_USER_ID = "";
      await expect(kit.starts.startEdit({ ...editBody, entityType: "skill_artifact", entityId: "s1" }, owner)).rejects.toThrow(ForbiddenError);
      expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
    });

    test("o dono tambem so edita a propria tarefa e o proprio artefato: os demais alvos nao pedem o dono", async () => {
      process.env.AGENT_CONFIG_OWNER_USER_ID = "someone-else";
      await expect(kit.starts.startEdit(editBody, owner)).resolves.toEqual(expect.any(String));
    });

    test.each([
      ["o artefato nao existe", "nao-existe"],
      ["o artefato e de outro usuario", "outro"],
      ["o artefato nao e do tipo pedido", "tipo"],
      ["o arquivo saiu da pasta (missing)", "missing"],
      ["o arquivo nao esta mais na pasta", "sumiu"],
    ])("%s: entra como entity-edit, que o worker termina failed (invalid_input), como o pedido antigo", async (_label, entityId) => {
      kit.artifacts.set("outro", { id: "outro", userId: "other", type: "skill", data: { path: KNOWN_FILE, missing: false } });
      kit.artifacts.set("tipo", { id: "tipo", userId: "owner-1", type: "agent", data: { path: KNOWN_FILE, missing: false } });
      kit.artifacts.set("missing", { id: "missing", userId: "owner-1", type: "skill", data: { path: KNOWN_FILE, missing: true } });
      kit.artifacts.set("sumiu", { id: "sumiu", userId: "owner-1", type: "skill", data: { path: "hermes/skills/b/SKILL.md", missing: false } });

      const id = await kit.starts.startEdit({ ...editBody, entityType: "skill_artifact", entityId }, owner);

      expect(await runOf(id)).toMatchObject({ kind: "entity-edit", payload: { entityType: "skill_artifact", entityId } });
    });
  });
});

describe("startAgentFileEdit (POST /api/ai/config/edit-request)", () => {
  const input = { path: KNOWN_FILE, request: "seja mais curto", clientMessageId: "edit-1" };

  test("vira uma agent-file-edit {path, request} e devolve o pedido inteiro (RequestDto), como a rota devolvia", async () => {
    const request = await kit.starts.startAgentFileEdit(input, owner);

    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(request).toMatchObject({ kind: "request", route: "steps", status: "queued", text: "seja mais curto" });
    expect(await runOf(request.id)).toMatchObject({ kind: "agent-file-edit", userId: "owner-1", payload: { path: KNOWN_FILE, request: "seja mais curto" } });
  });

  test("repetir o clientMessageId devolve o pedido ja aceito: uma execucao so", async () => {
    const first = await kit.starts.startAgentFileEdit(input, owner);
    const again = await kit.starts.startAgentFileEdit(input, owner);

    expect(again.id).toBe(first.id);
    expect(await kit.store.runs.list("owner-1", {})).toHaveLength(1);
    const other = await kit.starts.startAgentFileEdit({ ...input, clientMessageId: "edit-2" }, owner);
    expect(other.id).not.toBe(first.id);
  });

  test("o pedido de um texto que o contrato nao aceita e 400", async () => {
    await expect(kit.starts.startAgentFileEdit({ ...input, request: "x".repeat(4001) }, owner)).rejects.toThrow(InvalidInputError);
    expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  });
});
