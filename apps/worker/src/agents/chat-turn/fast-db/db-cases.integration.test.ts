import type { ChoiceCompletion } from "@repo/routing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createFreeSchemaModel } from "../../free-model/free-model";
import { openTurnHost, type TurnHost } from "../test-host";
import { commandResponse, runDbCase } from "./db-scenario";
import { DB_CASES } from "./eval-cases";

/**
 * Os casos de banco da avaliacao, do pedido ao SQLite, com respostas de mentira no formato do esquema: passam pela porta de
 * verdade (`createFreeSchemaModel`), pela conferencia dos campos e pelo caminho rapido. O mesmo conjunto roda com o modelo de
 * verdade na avaliacao (`pnpm eval:modelo banco`, `test/model-eval`).
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());

describe("casos do banco, do pedido ao SQLite", () => {
  test.each(DB_CASES)("$text", async (item) => {
    const complete = (async () => ({ answer: item.kind === "consulta" ? "consulta" : "registro", model: "roteadora-teste" })) as unknown as ChoiceCompletion;
    const freeSchema = createFreeSchemaModel({ apiKey: "chave-de-teste", fetch: async (_url, init) => commandResponse(JSON.parse(String(init?.body)), item.reply) });

    const result = await runDbCase(host, item, { complete, freeSchema });

    expect(result).toMatchObject({ status: "succeeded", ok: true, ...(item.path === "rapido" ? { fast: true } : {}) });
  });
});
