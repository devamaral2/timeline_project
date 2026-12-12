import type { RequestDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { getRequestDualRead, listRequestsDualRead, mergeNewestFirst, type LegacyRequestReader } from "./dual-read";
import type { RequestLookup } from "./request-read-model";

const dto = (id: string, createdAt: string): RequestDto => ({
  id, kind: "chat", route: "model", status: "completed", title: id, createdAt, updatedAt: createdAt, steps: [], entities: [],
  project: { id: "p", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null },
});

const NEW = dto("new-conversation", "2026-09-14T10:00:00.000Z");
const OLD = dto("legacy-task", "2026-09-13T10:00:00.000Z");

const readModel = (lookups: Record<string, RequestLookup>, listed: RequestDto[] = []) => ({
  get: async (_user: string, id: string): Promise<RequestLookup> => lookups[id] ?? { found: false, reason: "not_in_agents_db" },
  list: async () => listed,
});
const legacy = (calls: string[] = []): LegacyRequestReader => ({
  get: async (_user, id) => {
    calls.push(id);
    return id === OLD.id ? OLD : undefined;
  },
  list: async () => [OLD],
});

describe("leitura dupla de um pedido", () => {
  test("o id do agents.db responde sem olhar o armazenamento antigo", async () => {
    const calls: string[] = [];

    const found = await getRequestDualRead(readModel({ [NEW.id]: { found: true, request: NEW } }), legacy(calls), "u1", NEW.id);

    expect(found).toBe(NEW);
    expect(calls).toEqual([]);
  });

  test("o id que o agents.db nao conhece cai no armazenamento antigo, que o resolve", async () => {
    const calls: string[] = [];

    expect(await getRequestDualRead(readModel({}), legacy(calls), "u1", OLD.id)).toBe(OLD);
    expect(calls).toEqual([OLD.id]);
  });

  test("o id de uma execucao que nao e pedido tambem cai no antigo", async () => {
    const lookups: Record<string, RequestLookup> = { [OLD.id]: { found: false, reason: "not_a_request" } };

    expect(await getRequestDualRead(readModel(lookups), legacy(), "u1", OLD.id)).toBe(OLD);
  });

  test("nenhum dos dois conhece o id: undefined, e a rota responde 404", async () => {
    expect(await getRequestDualRead(readModel({}), legacy(), "u1", "ninguem")).toBeUndefined();
  });
});

describe("leitura dupla da lista", () => {
  test("as duas fontes juntas, do mais novo para o mais antigo, cortadas no limite", async () => {
    const middle = dto("middle", "2026-09-13T20:00:00.000Z");

    const list = await listRequestsDualRead(readModel({}, [NEW, middle]), legacy(), "u1", 3);

    expect(list.map((item) => item.id)).toEqual([NEW.id, middle.id, OLD.id]);
    expect((await listRequestsDualRead(readModel({}, [NEW, middle]), legacy(), "u1", 2)).map((item) => item.id)).toEqual([NEW.id, middle.id]);
  });

  test("a mesma hora desempata pelo id, do maior para o menor", () => {
    const a = dto("a", "2026-09-14T10:00:00.000Z");
    const b = dto("b", "2026-09-14T10:00:00.000Z");

    expect(mergeNewestFirst([a], [b]).map((item) => item.id)).toEqual(["b", "a"]);
  });
});
