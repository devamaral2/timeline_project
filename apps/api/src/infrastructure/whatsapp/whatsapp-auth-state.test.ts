import { describe, expect, test } from "vitest";
import { loadBaileys } from "./baileys-module";
import type { WhatsAppAuthStore } from "../../api-core/whatsapp/whatsapp-auth-store";
import { loadWhatsAppAuthState } from "./whatsapp-auth-state";

class MapAuthStore implements WhatsAppAuthStore {
  readonly rows = new Map<string, string>();
  async get(key: string) {
    return this.rows.get(key);
  }
  async write(entries: readonly { key: string; value: string | null }[]) {
    for (const { key, value } of entries) {
      if (value === null) this.rows.delete(key);
      else this.rows.set(key, value);
    }
  }
  async clear() {
    this.rows.clear();
  }
}

describe("estado de autenticacao da Baileys no banco", () => {
  test("sem nada guardado nasce uma sessao nova, nao pareada", async () => {
    const auth = await loadWhatsAppAuthState(new MapAuthStore(), await loadBaileys());

    expect(auth.paired).toBe(false);
    expect(auth.state.creds.registered).toBe(false);
  });

  test("o pareamento e as chaves sobrevivem a um reinicio (carregar de novo do mesmo banco)", async () => {
    const baileys = await loadBaileys();
    const store = new MapAuthStore();
    const first = await loadWhatsAppAuthState(store, baileys);
    const noiseKey = Buffer.from(first.state.creds.noiseKey.public);

    first.state.creds.me = { id: "5511999990000:1@s.whatsapp.net", name: "Rafael" };
    await first.saveCreds();
    await first.state.keys.set({
      "pre-key": { "7": { public: Buffer.from("pub"), private: Buffer.from("priv") } },
      session: { "5511888880000.0": Buffer.from([1, 2, 3, 250]) },
    });

    const second = await loadWhatsAppAuthState(store, baileys);

    expect(second.paired).toBe(true);
    expect(second.state.creds.me?.id).toBe("5511999990000:1@s.whatsapp.net");
    expect(Buffer.from(second.state.creds.noiseKey.public).equals(noiseKey)).toBe(true);
    const preKeys = await second.state.keys.get("pre-key", ["7", "8"]);
    expect(Object.keys(preKeys)).toEqual(["7"]);
    expect(Buffer.from(preKeys["7"]?.private ?? []).toString()).toBe("priv");
    const sessions = await second.state.keys.get("session", ["5511888880000.0"]);
    expect(Buffer.from(sessions["5511888880000.0"] ?? [])).toEqual(Buffer.from([1, 2, 3, 250]));
  });

  test("gravar uma chave com null a apaga", async () => {
    const baileys = await loadBaileys();
    const store = new MapAuthStore();
    const auth = await loadWhatsAppAuthState(store, baileys);
    await auth.state.keys.set({ session: { a: Buffer.from("x") } });
    expect([...store.rows.keys()]).toContain("session:a");

    await auth.state.keys.set({ session: { a: null } });

    expect(await auth.state.keys.get("session", ["a"])).toEqual({});
    expect([...store.rows.keys()]).not.toContain("session:a");
  });

  test("um registro corrompido nao vira uma sessao nova: o erro sobe, para o dono nao perder o pareamento sem saber", async () => {
    const store = new MapAuthStore();
    store.rows.set("creds", "{nao e json");

    await expect(loadWhatsAppAuthState(store, await loadBaileys())).rejects.toThrow(/creds/);
  });

  test("clear apaga tudo e a proxima carga pede um pareamento novo", async () => {
    const baileys = await loadBaileys();
    const store = new MapAuthStore();
    const auth = await loadWhatsAppAuthState(store, baileys);
    auth.state.creds.me = { id: "x@s.whatsapp.net" };
    await auth.saveCreds();

    await store.clear();

    expect((await loadWhatsAppAuthState(store, baileys)).paired).toBe(false);
  });
});
