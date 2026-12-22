import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAdminCheck } from "./admin-check";

/**
 * A pergunta ao auth "esta pessoa e administradora?" (#492): so um `{ admin: true }` do auth e "sim". Qualquer outra coisa (sem
 * caminho interno, auth fora do ar, recusa, resposta estranha) e "nao", e o log diz por que.
 */
const URL = "http://auth-internal:3700";
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(fetch: typeof globalThis.fetch | undefined, options: { url?: string | undefined; credentialFile?: string } = {}) {
  const warnings: string[] = [];
  const isAdmin = createAdminCheck({ url: "url" in options ? options.url : URL, ...(options.credentialFile ? { credentialFile: options.credentialFile } : {}), ...(fetch ? { fetch } : {}), warn: (message) => warnings.push(message) });
  return { isAdmin, warnings };
}

describe("a pergunta ao auth", () => {
  it("pergunta pela porta interna, so com o id da pessoa, e o sim do auth vale", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const { isAdmin, warnings } = setup(async (url, init) => {
      calls.push({ url: String(url), init: init as RequestInit });
      return reply(200, { admin: true });
    });

    expect(await isAdmin("ana")).toBe(true);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${URL}/internal/admin`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ userId: "ana" });
    expect(calls[0]?.init.redirect).toBe("error");
    expect(warnings).toEqual([]);
  });

  it("o nao do auth e nao, sem aviso; a cada pergunta, nada fica guardado", async () => {
    let admin = true;
    const { isAdmin, warnings } = setup(async () => reply(200, { admin }));

    expect(await isAdmin("ana")).toBe(true);
    admin = false;
    expect(await isAdmin("ana")).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("leva a credencial do worker, lida a cada pergunta", async () => {
    const dir = await mkdtemp(join(tmpdir(), "admin-check-"));
    try {
      const file = join(dir, "token");
      await writeFile(file, "primeiro\n");
      const seen: (string | undefined)[] = [];
      const { isAdmin } = setup(
        async (_url, init) => {
          seen.push(new Headers(init?.headers).get("authorization") ?? undefined);
          return reply(200, { admin: true });
        },
        { credentialFile: file },
      );

      await isAdmin("ana");
      await writeFile(file, "segundo\n");
      await isAdmin("ana");

      expect(seen).toEqual(["Bearer primeiro", "Bearer segundo"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["o auth recusa o worker (401)", async () => reply(401, {})],
    ["o auth nao responde (503)", async () => reply(503, { code: "verifier_unavailable" })],
    ["a resposta nao e do formato", async () => reply(200, { admin: "true" })],
    ["a resposta nao e JSON", async () => new Response("<html>", { status: 200 })],
    [
      "a rede cai",
      async () => {
        throw new Error("ECONNREFUSED");
      },
    ],
  ])("na duvida e pessoa comum, e o log diz: %s", async (_name, fetch) => {
    const { isAdmin, warnings } = setup(fetch as typeof globalThis.fetch);

    expect(await isAdmin("ana")).toBe(false);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("pessoa comum");
    expect(warnings[0]).not.toContain("ECONNREFUSED");
  });

  it("sem caminho interno para o auth (producao antes do #469), nao pergunta, e o log diz uma vez que segue a regra comum", async () => {
    let asked = 0;
    const { isAdmin, warnings } = setup(
      async () => {
        asked += 1;
        return reply(200, { admin: true });
      },
      { url: undefined },
    );

    expect(await isAdmin("ana")).toBe(false);
    expect(await isAdmin("bia")).toBe(false);

    expect(asked).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("AUTH_INTERNAL_URL");
    expect(warnings[0]).toContain("regra comum");
  });
});
