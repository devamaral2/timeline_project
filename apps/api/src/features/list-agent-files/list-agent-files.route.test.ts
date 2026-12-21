import { describe, expect, test, vi } from "vitest";
import type { AgentFilesService } from "@repo/agent-files";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { listAgentFilesRoute } from "./list-agent-files.route";

const KEY = "gateway-key-with-at-least-32-characters";
const OWNER = "admin-1";

const headers = (userId: string) => ({ "x-auth-gateway-key": KEY, "x-auth-user-id": userId });
// O papel (#461) vem do auth, so numa sessao: `x-auth-credential: session` e `x-auth-admin: true`.
const adminHeaders = (userId: string) => ({ ...headers(userId), "x-auth-credential": "session", "x-auth-admin": "true" });

async function setup() {
  const entries = vi.fn(() => [{ path: "hermes/skills/a/SKILL.md", kind: "skill" as const, hash: "h", missing: false, tags: [], description: "a" }]);
  const app = createFastifyInstance();
  registerApiRoutes(app, [listAgentFilesRoute({ entries } as unknown as Pick<AgentFilesService, "entries">)], {
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, entries };
}

describe("GET /api/ai/config (arquivos do agente)", () => {
  test("quem administra lista as skills e os agentes sem o texto", async () => {
    const { app, entries } = await setup();

    const response = await app.inject({ method: "GET", url: "/api/ai/config", headers: adminHeaders(OWNER) });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ files: [expect.objectContaining({ path: "hermes/skills/a/SKILL.md" })] });
    expect(entries).toHaveBeenCalledTimes(1);
    await app.close();
  });

  test("quem nao administra recebe 403, mesmo em sessao; chamador interno e cabecalho solto tambem", async () => {
    const { app, entries } = await setup();
    const session = { ...headers("someone-else"), "x-auth-credential": "session" };

    const common = await app.inject({ method: "GET", url: "/api/ai/config", headers: session });
    expect(common.statusCode).toBe(403);
    expect(common.json()).toEqual({ error: "Só quem administra altera a configuração do agente." });

    const internal = await app.inject({ method: "GET", url: "/api/ai/config", headers: headers("someone-else") });
    expect(internal.statusCode).toBe(403);

    // O papel so vale numa sessao: o cabecalho sozinho (chamador interno) nunca administra.
    const forged = await app.inject({ method: "GET", url: "/api/ai/config", headers: { ...headers(OWNER), "x-auth-admin": "true" } });
    expect(forged.statusCode).toBe(403);
    expect(entries).not.toHaveBeenCalled();
    await app.close();
  });

  test("sem a identidade do gateway a rota e 401", async () => {
    const { app } = await setup();

    const response = await app.inject({ method: "GET", url: "/api/ai/config" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "Unauthorized" });
    await app.close();
  });
});
