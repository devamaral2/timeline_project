import { describe, expect, test, vi } from "vitest";
import { AgentFileNotFoundError, type AgentFilesService } from "@repo/agent-files";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { readAgentFileRoute } from "./read-agent-file.route";

const KEY = "gateway-key-with-at-least-32-characters";
const OWNER = "owner-1";
const PATH = "hermes/skills/a/SKILL.md";

const headers = (userId: string) => ({ "x-auth-gateway-key": KEY, "x-auth-user-id": userId });
// O papel (#461) vem do auth, so numa sessao: `x-auth-credential: session` e `x-auth-admin: true`.
const adminHeaders = (userId: string) => ({ ...headers(userId), "x-auth-credential": "session", "x-auth-admin": "true" });

async function setup() {
  const read = vi.fn((path: string) => {
    if (path !== PATH) throw new AgentFileNotFoundError(path);
    return { path, text: "# a" };
  });
  const app = createFastifyInstance();
  registerApiRoutes(app, [readAgentFileRoute({ read } as unknown as Pick<AgentFilesService, "read">)], {
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, read };
}

describe("GET /api/ai/config/file", () => {
  test("quem administra le o texto do arquivo pelo caminho da listagem", async () => {
    const { app, read } = await setup();

    const response = await app.inject({ method: "GET", url: `/api/ai/config/file?path=${PATH}`, headers: adminHeaders(OWNER) });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ path: PATH, text: "# a" });
    expect(read).toHaveBeenCalledWith(PATH);
    await app.close();
  });

  test("um arquivo que nao existe e 404 com a mensagem do servico", async () => {
    const { app } = await setup();

    const response = await app.inject({ method: "GET", url: "/api/ai/config/file?path=hermes/skills/b/SKILL.md", headers: adminHeaders(OWNER) });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Arquivo ou backup não encontrado: hermes/skills/b/SKILL.md" });
    await app.close();
  });

  test("caminho ausente, vazio ou repetido e 400", async () => {
    const { app, read } = await setup();

    for (const url of ["/api/ai/config/file", `/api/ai/config/file?path=${PATH}&path=${PATH}`]) {
      const response = await app.inject({ method: "GET", url, headers: adminHeaders(OWNER) });
      expect(response.statusCode, url).toBe(400);
    }
    expect(read).not.toHaveBeenCalled();
    await app.close();
  });

  test("quem nao administra recebe 403 sem o servico ser chamado", async () => {
    const { app, read } = await setup();

    const response = await app.inject({ method: "GET", url: `/api/ai/config/file?path=${PATH}`, headers: headers("someone-else") });

    expect(response.statusCode).toBe(403);
    expect(read).not.toHaveBeenCalled();
    await app.close();
  });
});
