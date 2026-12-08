import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { whatsAppReaderContract } from "../../../api-core/whatsapp/testing/whatsapp-reader.contract";
import { createSqliteTestContext, type SqliteTestContext } from "../testing/sqlite-test-context";
import { SqliteBridgeLedger } from "./sqlite-bridge-ledger";
import { SqliteWhatsAppAuthStore } from "./sqlite-whatsapp-auth-store";
import { SqliteWhatsAppStore } from "./sqlite-whatsapp-store";

let context: SqliteTestContext;

beforeAll(async () => {
  context = await createSqliteTestContext();
});
afterAll(async () => {
  await context.stop();
});
beforeEach(async () => {
  await context.reset();
});

// O mesmo contrato do falso em memoria: o agente de WhatsApp le por esta porta.
whatsAppReaderContract("SqliteWhatsAppStore", async () => {
  await context.reset();
  return new SqliteWhatsAppStore(context.database);
});

describe("SqliteBridgeLedger", () => {
  const T0 = new Date("2026-12-08T12:00:00.000Z");
  const later = (ms: number) => new Date(T0.getTime() + ms);

  test("um processo so tem a vez; o outro a ganha quando ela vence ou e devolvida", async () => {
    const ledger = new SqliteBridgeLedger(context.database);

    expect(await ledger.claim("api-1", T0, 60_000)).toBe(true);
    expect(await ledger.claim("api-2", later(30_000), 60_000)).toBe(false);
    // Quem tem a vez a renova.
    expect(await ledger.claim("api-1", later(30_000), 60_000)).toBe(true);
    expect(await ledger.claim("api-2", later(60_000), 60_000)).toBe(false);
    // Passou do prazo sem renovar: o processo morreu e a vez fica livre.
    expect(await ledger.claim("api-2", later(91_000), 60_000)).toBe(true);
    expect(await ledger.claim("api-1", later(92_000), 60_000)).toBe(false);

    await ledger.release("api-1");
    expect(await ledger.claim("api-1", later(93_000), 60_000)).toBe(false);
    await ledger.release("api-2");
    expect(await ledger.claim("api-1", later(94_000), 60_000)).toBe(true);
  });

  test("o aviso da queda em curso sobrevive a um reinicio da API", async () => {
    expect(await new SqliteBridgeLedger(context.database).isAlertOpen()).toBe(false);

    await new SqliteBridgeLedger(context.database).setAlertOpen(true);

    expect(await new SqliteBridgeLedger(context.database).isAlertOpen()).toBe(true);
    await new SqliteBridgeLedger(context.database).setAlertOpen(false);
    expect(await new SqliteBridgeLedger(context.database).isAlertOpen()).toBe(false);
  });
});

describe("SqliteWhatsAppAuthStore", () => {
  test("grava, le, apaga uma chave e limpa tudo; a sessao fica no banco depois de abrir de novo", async () => {
    const first = new SqliteWhatsAppAuthStore(context.database);
    await first.write([
      { key: "creds", value: '{"a":1}' },
      { key: "session:x", value: "s" },
    ]);

    const second = new SqliteWhatsAppAuthStore(context.database);
    expect(await second.get("creds")).toBe('{"a":1}');

    await second.write([{ key: "session:x", value: null }, { key: "creds", value: '{"a":2}' }]);
    expect(await second.get("session:x")).toBeUndefined();
    expect(await second.get("creds")).toBe('{"a":2}');

    await second.clear();
    expect(await second.get("creds")).toBeUndefined();
  });

  test("uma gravacao que falha no meio nao grava nada", async () => {
    const store = new SqliteWhatsAppAuthStore(context.database);
    await store.write([{ key: "a", value: "1" }]);

    await expect(store.write([{ key: "a", value: "2" }, { key: "b", value: undefined as unknown as string }])).rejects.toThrow();

    expect(await store.get("a")).toBe("1");
  });
});
