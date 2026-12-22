import { describe, expect, it, vi } from "vitest";
import {
  ACCESS_KEY_OWNER_PATH,
  MACHINE_OWNER_KEY_VARIABLE,
  createMachineOwner,
  machineOwnerKeyFrom,
  waitForMachineOwner,
} from "./machine-owner";

const KEY = "bak_chave-do-dono-da-maquina";
const URL_ = "http://127.0.0.1:3700";

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(reply: (call: { url: string; body: unknown; init: RequestInit }) => Response | Promise<Response>) {
  const calls: { url: string; body: unknown; init: RequestInit }[] = [];
  let now = 1_000_000;
  const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), body: JSON.parse(String(init?.body ?? "null")) as unknown, init: init ?? {} };
    calls.push(call);
    return reply(call);
  });
  const owner = createMachineOwner({ key: KEY, authInternalUrl: URL_, fetch: fetchStub as unknown as typeof fetch, now: () => now });
  return { owner, calls, advance: (ms: number) => (now += ms) };
}

describe("o dono da maquina pela chave de acesso", () => {
  it("pergunta ao auth de quem e a chave, com a chave so no corpo", async () => {
    const { owner, calls } = setup(() => json(200, { userId: "ana" }));

    expect(await owner.resolve()).toBe("ana");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${URL_}${ACCESS_KEY_OWNER_PATH}`);
    expect(calls[0]?.url).not.toContain(KEY);
    expect(calls[0]?.body).toEqual({ key: KEY });
    expect(calls[0]?.init).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.stringify(calls[0]?.init.headers)).not.toContain(KEY);
  });

  it("aceita o endereco com barra no fim", async () => {
    const calls: string[] = [];
    const owner = createMachineOwner({
      key: KEY,
      authInternalUrl: `${URL_}/`,
      fetch: (async (url: string | URL | Request) => {
        calls.push(String(url));
        return json(200, { userId: "ana" });
      }) as unknown as typeof fetch,
    });

    expect(await owner.resolve()).toBe("ana");
    expect(calls).toEqual([`${URL_}${ACCESS_KEY_OWNER_PATH}`]);
  });

  it("sem chave ou sem endereco do auth nao ha dono, e nem pergunta", async () => {
    const stub = vi.fn();
    for (const options of [{ authInternalUrl: URL_ }, { key: KEY }, { key: "  ", authInternalUrl: URL_ }, { key: KEY, authInternalUrl: "" }]) {
      expect(await createMachineOwner({ ...options, fetch: stub as unknown as typeof fetch }).resolve()).toBeUndefined();
    }
    expect(stub).not.toHaveBeenCalled();
  });

  it("fecha: chave recusada, resposta torta, erro de rede, demora e redirecionamento nao dao dono", async () => {
    for (const reply of [
      () => json(401, { code: "authentication_failed" }),
      () => json(403),
      () => json(429),
      () => json(500),
      () => json(200, {}),
      () => json(200, { userId: "" }),
      () => json(200, { userId: 7 }),
      () => new Response("nao e json", { status: 200 }),
      () => {
        throw new TypeError("fetch failed");
      },
    ]) {
      expect(await setup(reply).owner.resolve()).toBeUndefined();
    }
  });

  it("a demora do auth tem teto: a chamada leva um sinal que se cancela", async () => {
    const { owner, calls } = setup(() => json(200, { userId: "ana" }));
    await owner.resolve();

    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("guarda a resposta por pouco tempo: revogar a chave vale logo, sem uma volta por turno", async () => {
    let status = 200;
    const { owner, calls, advance } = setup(() => (status === 200 ? json(200, { userId: "ana" }) : json(401)));

    expect(await owner.resolve()).toBe("ana");
    expect(await owner.resolve()).toBe("ana");
    expect(calls).toHaveLength(1);

    status = 401;
    advance(31_000);
    expect(await owner.resolve()).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it("guarda tambem a recusa, por menos tempo, para uma chave ruim nao martelar o auth", async () => {
    let status = 401;
    const { owner, calls, advance } = setup(() => (status === 200 ? json(200, { userId: "ana" }) : json(401)));

    expect(await owner.resolve()).toBeUndefined();
    expect(await owner.resolve()).toBeUndefined();
    expect(calls).toHaveLength(1);

    status = 200;
    advance(6_000);
    expect(await owner.resolve()).toBe("ana");
  });

  it("a falha passageira (rede, 5xx) so fica guardada por 2 s, e `fresh` ignora o que esta guardado", async () => {
    let up = false;
    const { owner, calls, advance } = setup(() => (up ? json(200, { userId: "ana" }) : json(503)));

    expect(await owner.resolve()).toBeUndefined();
    expect(await owner.resolve()).toBeUndefined();
    expect(calls).toHaveLength(1);

    up = true;
    expect(await owner.resolve({ fresh: true })).toBe("ana");
    expect(calls).toHaveLength(2);

    up = false;
    advance(31_000);
    expect(await owner.resolve()).toBeUndefined();
    up = true;
    advance(2_500);
    expect(await owner.resolve()).toBe("ana");
  });

  it("os pedidos que chegam juntos viram uma pergunta so", async () => {
    const { owner, calls } = setup(() => json(200, { userId: "ana" }));

    expect(await Promise.all([owner.resolve(), owner.resolve(), owner.resolve()])).toEqual(["ana", "ana", "ana"]);
    expect(calls).toHaveLength(1);
  });

  it("nunca deixa a chave num erro: o que sobe a quem chama e so `undefined`", async () => {
    const { owner } = setup(() => {
      throw new Error(`falhou com ${KEY}`);
    });

    await expect(owner.resolve()).resolves.toBeUndefined();
  });
});

describe("a chave guardada na maquina", () => {
  it("le a variavel, sem espaco, e trata o vazio como ausente", () => {
    expect(machineOwnerKeyFrom({ [MACHINE_OWNER_KEY_VARIABLE]: ` ${KEY}\n` })).toBe(KEY);
    expect(machineOwnerKeyFrom({ [MACHINE_OWNER_KEY_VARIABLE]: "" })).toBeUndefined();
    expect(machineOwnerKeyFrom({})).toBeUndefined();
  });

  it("so vale uma chave de acesso: outra credencial colada ali nao e usada", () => {
    expect(machineOwnerKeyFrom({ [MACHINE_OWNER_KEY_VARIABLE]: "bdk_chave-de-dispositivo" })).toBeUndefined();
    expect(machineOwnerKeyFrom({ [MACHINE_OWNER_KEY_VARIABLE]: "eyJhbGciOi.sessao.jwt" })).toBeUndefined();
  });
});

describe("esperar o dono ao subir", () => {
  it("tenta de novo ate o auth responder, e para no prazo", async () => {
    let tries = 0;
    const owner = { resolve: async (options?: { fresh?: boolean }) => (options?.fresh && ++tries >= 3 ? "ana" : undefined) };
    const sleeps: number[] = [];

    expect(await waitForMachineOwner(owner, { attempts: 5, delayMs: 200, sleep: async (ms) => void sleeps.push(ms) })).toBe("ana");
    expect(tries).toBe(3);
    expect(sleeps).toEqual([200, 200]);
  });

  it("fecha quando o auth nunca responde", async () => {
    const owner = { resolve: vi.fn(async () => undefined) };

    expect(await waitForMachineOwner(owner, { attempts: 3, delayMs: 1, sleep: async () => undefined })).toBeUndefined();
    expect(owner.resolve).toHaveBeenCalledTimes(3);
  });
});
