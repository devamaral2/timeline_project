import type { AgentProfileName } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import type { AgentProfile } from "../../api-core/agents/agent-profile";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { listAgentOptionsRoute } from "./list-agent-options.route";

const KEY = "gateway-key-with-at-least-32-characters";
const OWNER = "owner-1";
const headers = (userId: string) => ({ "x-auth-gateway-key": KEY, "x-auth-user-id": userId });

const PROFILES: Record<string, Pick<AgentProfile, "label" | "users">> = {
  entidades: { label: "Entidades", users: "all" },
  refeicoes: { label: "Refeições", users: "all" },
  email: { label: "E-mail e treinos", users: "owner" },
  whatsapp: { label: "WhatsApp", users: "owner" },
  geral: { label: "Geral", users: "all" },
};

function setup(available: readonly AgentProfileName[], configured: { owner: string | undefined } = { owner: OWNER }) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [listAgentOptionsRoute({ available, profile: (name) => PROFILES[name] as AgentProfile, ownerUserId: configured.owner })], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return app;
}

async function agentsFor(app: ReturnType<typeof setup>, userId: string) {
  const response = await app.inject({ method: "GET", url: "/api/requests/agents", headers: headers(userId) });
  expect(response.statusCode).toBe(200);
  return JSON.parse(response.body) as { agents: { name: string; label: string }[] };
}

describe("GET /api/requests/agents (perfis que a pessoa pode escolher)", () => {
  test("o dono recebe todos os perfis disponiveis, na ordem, com o rotulo do perfil", async () => {
    const app = setup(["entidades", "refeicoes", "email", "whatsapp", "geral"]);

    expect(await agentsFor(app, OWNER)).toEqual({
      agents: [
        { name: "entidades", label: "Entidades" },
        { name: "refeicoes", label: "Refeições" },
        { name: "email", label: "E-mail e treinos" },
        { name: "whatsapp", label: "WhatsApp" },
        { name: "geral", label: "Geral" },
      ],
    });
    await app.close();
  });

  test("quem nao e o dono nao recebe os perfis so do dono", async () => {
    const app = setup(["entidades", "email", "whatsapp", "geral"]);

    expect((await agentsFor(app, "other-user")).agents.map((agent) => agent.name)).toEqual(["entidades", "geral"]);
    await app.close();
  });

  test("sem dono definido ninguem recebe os perfis do dono", async () => {
    const app = setup(["email", "geral"], { owner: undefined });

    expect((await agentsFor(app, OWNER)).agents.map((agent) => agent.name)).toEqual(["geral"]);
    await app.close();
  });

  test("sem perfil disponivel neste ambiente a lista vem vazia", async () => {
    const app = setup([]);

    expect(await agentsFor(app, OWNER)).toEqual({ agents: [] });
    await app.close();
  });
});
