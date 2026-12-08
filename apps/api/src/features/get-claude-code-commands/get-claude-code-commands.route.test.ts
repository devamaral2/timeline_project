import { expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import type { ClaudeCodeStatus } from "../../infrastructure/claude-code/claude-code-probe";
import { getClaudeCodeCommandsRoute } from "./get-claude-code-commands.route";

const KEY = "gateway-key-with-at-least-32-characters";
const SUBSCRIBED: ClaudeCodeStatus = {
  available: true,
  subscription: "max",
  models: [{ id: "default", name: "Padrão do Claude Code" }],
  commands: [{ name: "context", description: "Contexto", argumentHint: "", aliases: [], source: "builtin" }],
};

async function get(userId: string, owner: string | undefined, status: ClaudeCodeStatus = SUBSCRIBED) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [getClaudeCodeCommandsRoute({ status: async () => status }, () => owner)], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  const response = await app.inject({
    method: "GET",
    url: "/api/requests/model/claude-code/commands",
    headers: { "x-auth-gateway-key": KEY, "x-auth-user-id": userId },
  });
  await app.close();
  return { status: response.statusCode, body: JSON.parse(response.body) as unknown };
}

test("o dono desta maquina recebe os comandos do Claude Code", async () => {
  expect(await get("dono", "dono")).toEqual({ status: 200, body: { commands: SUBSCRIBED.commands } });
});

test("outra pessoa, ou nenhum dono configurado, recebe 404: o provedor nao existe para ela", async () => {
  expect((await get("outro", "dono")).status).toBe(404);
  expect((await get("dono", undefined)).status).toBe(404);
});

test("sem login no claude, 404 tambem para o dono", async () => {
  expect((await get("dono", "dono", { available: false, reason: "sem login" })).status).toBe(404);
});
