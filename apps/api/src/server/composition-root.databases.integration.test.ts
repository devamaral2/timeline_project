import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { openAppDatabase } from "@repo/domain/persistence";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApiRuntime } from "./composition-root";

/**
 * No container, quem aplica as migrations e o `initContainer` do pod, uma vez, antes da API e do worker (ADR 0058): a
 * API so abre os arquivos e recusa o que nao foi migrado, em vez de migrar sozinha e disputar o schema com o worker.
 */

const GATEWAY_KEY = "gateway-key-with-at-least-32-characters!!";
const quiet = { warn() {}, error() {} };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "api-databases-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const options = (extra: Record<string, unknown> = {}) => ({
  databasePath: join(dir, "app.sqlite"),
  authInternalServiceKey: GATEWAY_KEY,
  logger: quiet,
  ...extra,
});

describe("a API sobre bancos ja migrados", () => {
  test("em modo existing, recusa o app.db que nao existe e nao o cria", async () => {
    await expect(createApiRuntime(options({ databaseMode: "existing" }))).rejects.toThrow(/does not exist/);
  });

  test("em modo existing, recusa o app.db com migration pendente", async () => {
    const stale = openAppDatabase(join(dir, "app.sqlite"), { migrations: [] });
    stale.close();

    await expect(createApiRuntime(options({ databaseMode: "existing" }))).rejects.toThrow(/pending migrations/);
  });

  test("em modo existing, abre o app.db migrado e o agents.db migrado, e fecha os dois", async () => {
    openAppDatabase(join(dir, "app.sqlite")).close();
    openAgentsDatabase(join(dir, "agents.sqlite")).close();

    const runtime = await createApiRuntime(options({ databaseMode: "existing", agentsDatabasePath: join(dir, "agents.sqlite") }));
    expect(runtime.agents).toBeDefined();
    await runtime.close();
  });

  test("recusa o agents.db que nao foi migrado, e fecha o app.db que ja tinha aberto", async () => {
    openAppDatabase(join(dir, "app.sqlite")).close();

    await expect(
      createApiRuntime(options({ databaseMode: "existing", agentsDatabasePath: join(dir, "agents.sqlite") })),
    ).rejects.toThrow(/does not exist/);
  });

  test("sem o modo, continua migrando o proprio arquivo (testes e `pnpm db:migrate`)", async () => {
    const runtime = await createApiRuntime(options());
    expect(runtime.agents).toBeUndefined();
    await runtime.close();
  });
});
