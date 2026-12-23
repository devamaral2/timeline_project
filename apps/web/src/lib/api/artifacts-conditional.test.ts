import { afterEach, expect, test, vi } from "vitest";
import { getArtifact } from "./artifacts";

afterEach(() => vi.unstubAllGlobals());

const BODY = { id: "art-1", name: "Conta de dezembro" };

/** A API de verdade no que importa aqui: o `ETag` na resposta e o 304 para quem o manda de volta. */
function stubServer(tag: string) {
  const sent: (string | null)[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const ifNoneMatch = new Headers(init.headers).get("If-None-Match");
    sent.push(ifNoneMatch);
    return ifNoneMatch === `"${tag}"`
      ? new Response(null, { status: 304, headers: { etag: `"${tag}"` } })
      : new Response(JSON.stringify(BODY), { status: 200, headers: { etag: `"${tag}"` } });
  });
  return sent;
}

test("reler com a cópia em memória é condicional, e o 304 devolve a própria cópia", async () => {
  const sent = stubServer("v1");
  const copy = await getArtifact("art-1");

  const again = await getArtifact("art-1", copy);

  expect(sent).toEqual([null, '"v1"']);
  expect(again).toBe(copy);
});

test("sem cópia, a leitura traz o corpo inteiro", async () => {
  const sent = stubServer("v1");
  await getArtifact("art-1");

  expect(await getArtifact("art-1")).toEqual(BODY);
  expect(sent).toEqual([null, null]);
});
