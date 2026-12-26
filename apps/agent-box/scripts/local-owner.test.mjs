import { describe, expect, it, vi } from "vitest";
import { boxInheritedEnv, resolveLocalOwner } from "./local-owner.mjs";

const KEY = "bak_chave-do-dono-da-maquina";
const json = (status, body = {}) => new Response(JSON.stringify(body), { status });
const base = { BRAID_OWNER_ACCESS_KEY: KEY, AUTH_INTERNAL_URL: "http://127.0.0.1:3700" };
const noWait = { attempts: 2, delayMs: 0, sleep: async () => undefined };

describe("o dono do box local (ADR 0057)", () => {
  it("e o usuario que o auth devolve para a chave que a maquina guarda", async () => {
    const calls = [];
    const fetch = vi.fn(async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return json(200, { userId: "ana" });
    });

    expect(await resolveLocalOwner(base, { fetch, wait: noWait })).toEqual({ owner: "ana" });
    expect(calls).toEqual([{ url: "http://127.0.0.1:3700/internal/access-keys/owner", body: { key: KEY } }]);
  });

  it("sem AUTH_INTERNAL_URL usa a porta interna do auth desta maquina", async () => {
    const fetch = vi.fn(async () => json(200, { userId: "ana" }));

    await resolveLocalOwner({ BRAID_OWNER_ACCESS_KEY: KEY, AUTH_INTERNAL_PORT: "3712" }, { fetch, wait: noWait });

    expect(String(fetch.mock.calls[0][0])).toBe("http://127.0.0.1:3712/internal/access-keys/owner");
  });

  it("espera o auth subir: o box sobe junto com ele, e a primeira pergunta falha", async () => {
    let tries = 0;
    const fetch = vi.fn(async () => {
      tries += 1;
      if (tries < 3) throw new TypeError("fetch failed");
      return json(200, { userId: "ana" });
    });

    expect(await resolveLocalOwner(base, { fetch, wait: { attempts: 5, delayMs: 0, sleep: async () => undefined } })).toEqual({ owner: "ana" });
  });

  it("sem chave nao ha dono, nem pergunta, e o motivo diz o que guardar sem citar valor", async () => {
    const fetch = vi.fn();

    const result = await resolveLocalOwner({ AUTH_INTERNAL_URL: base.AUTH_INTERNAL_URL }, { fetch, wait: noWait });

    expect(result.owner).toBeUndefined();
    expect(result.reason).toContain("BRAID_OWNER_ACCESS_KEY");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("chave recusada (revogada, vencida) ou auth que nunca responde: sem dono, e o motivo nao cita a chave", async () => {
    for (const fetch of [async () => json(401), async () => json(500), async () => { throw new TypeError(`falhou ${KEY}`); }]) {
      const result = await resolveLocalOwner(base, { fetch, wait: noWait });

      expect(result.owner).toBeUndefined();
      expect(result.reason).toBeTruthy();
      expect(JSON.stringify(result)).not.toContain(KEY);
    }
  });

  it("nao existe mais dono por id: AGENT_BOX_LOCAL_OWNER_USER_ID e o AGENT_BOX_OWNER_USER_ID do ambiente nao valem", async () => {
    const fetch = vi.fn(async () => json(401));

    const result = await resolveLocalOwner({ ...base, AGENT_BOX_LOCAL_OWNER_USER_ID: "invasor", AGENT_BOX_OWNER_USER_ID: "invasor" }, { fetch, wait: noWait });

    expect(result.owner).toBeUndefined();
  });
});

describe("o ambiente que o box local herda", () => {
  it("fica sem a chave do dono, sem o acesso ao 1Password e sem a chave do modelo da conferencia: o coder roda comandos com acesso aos arquivos", () => {
    const env = boxInheritedEnv({
      PATH: "/usr/bin",
      HOME: "/home/dono",
      BRAID_OWNER_ACCESS_KEY: KEY,
      FREE_MODEL_API_KEY: "sk-or",
      AUTH_OP_SERVICE_ACCOUNT_TOKEN: "ops_x",
      WORKER_OP_ENVIRONMENT_ID: "env",
      OP_SERVICE_ACCOUNT_TOKEN: "ops_y",
      AGENT_BOX_LOCAL_OWNER_USER_ID: "invasor",
      UNSET: undefined,
    });

    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/dono" });
    expect(JSON.stringify(env)).not.toContain(KEY);
  });
});
