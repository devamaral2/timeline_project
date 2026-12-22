import { describe, expect, test, vi } from "vitest";
import type { AgentFilesService } from "@repo/agent-files";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance } from "../../server/route-registrar";
import { listAgentFilesRoute } from "./list-agent-files.route";
import { as, asAdmin, registerApiRoutes } from "../../testing/auth-badges";

const OWNER = "admin-1";

const headers = (userId: string) => (as(userId));
// O papel (#461) vem do auth, so numa sessao: `x-auth-credential: session` e `x-auth-admin: true`.
const adminHeaders = (userId: string) => (asAdmin(userId));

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

  test("quem nao administra recebe 403, mesmo em sessao; o cabecalho solto nao o faz administrador", async () => {
    const { app, entries } = await setup();
    const session = headers("someone-else");

    const common = await app.inject({ method: "GET", url: "/api/ai/config", headers: session });
    expect(common.statusCode).toBe(403);
    expect(common.json()).toEqual({ error: "Só quem administra altera a configuração do agente." });

    // O papel vem so do cracha do auth, e so numa sessao: o cabecalho solto nunca administra.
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
