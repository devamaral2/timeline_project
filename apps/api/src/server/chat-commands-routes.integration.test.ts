import type { PersonAgentsDto, PersonChatCommandsDto } from "@repo/contracts";
import { personChatCommandsSchema } from "@repo/contracts/schemas";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";
import { fakeSkillRepository } from "../testing/fake-skill-repository";

/** Os comandos do chat (ADR 0106) pela API de verdade, sobre o `app.db` migrado: os agentes, as skills e o vault da pessoa. */

const PUBLIC_KEY = "v1:MCowBQYDK2VuAyEAAyyYy36V45jwQH_mttKxYcLiIrmbV2qMvkT0iTnyowQ";
const REPOSITORIES = { "dono/skills": { "receitas/SKILL.md": "---\nname: receitas\ndescription: Use para cozinhar.\n---\n\nPassos.\n" } };

let ctx: SqliteTestContext;
let app: ApiTestApp;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: PUBLIC_KEY }, { skillRepository: fakeSkillRepository(REPOSITORIES) });
}, 120_000);

beforeEach(() => ctx.reset());

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

async function call(method: string, path: string, body?: unknown, userId = "ana") {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(userId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const list = async (userId = "ana") => (await call("GET", "/api/requests/commands", undefined, userId)).json as PersonChatCommandsDto;
const owners = async (name: string, userId = "ana") => (await list(userId)).commands.find((command) => command.name === name)?.agents.map((agent) => agent.name);
const programmer = async () => {
  const { agents } = (await call("GET", "/api/ai/agents")).json as PersonAgentsDto;
  return agents.find((agent) => agent.origin === "programmer")!;
};

describe("GET /api/requests/commands", () => {
  it("traz os da conversa e os das skills, cada um com os agentes que o tem", async () => {
    const { status, json } = await call("GET", "/api/requests/commands");

    expect(status).toBe(200);
    expect(personChatCommandsSchema.parse(json)).toEqual(json);
    expect(await owners("compact")).toEqual([]);
    expect(await owners("tdd")).toEqual(["Programador"]);
    expect(await owners("grilling")).toEqual(["Programador", "Pesquisador", "Revisor"]);
  });

  it("a skill desligada no agente some; a instalada entra quando ele a liga, so para quem a instalou", async () => {
    const { commit } = (await call("GET", "/api/ai/skills/available?source=dono/skills")).json;
    const installed = (await call("POST", "/api/ai/skills", { source: "dono/skills", commit, path: "receitas" })).json.skill;
    const { id } = await programmer();
    expect(await owners("receitas")).toBeUndefined();

    await call("PATCH", `/api/ai/agents/${id}`, { features: ["app.read", "skill.grilling"], skills: [installed.id] });

    expect(await owners("tdd")).toBeUndefined();
    expect(await owners("receitas")).toEqual(["Programador"]);
    expect(await owners("receitas", "bia")).toBeUndefined();
    expect(await owners("tdd", "bia")).toEqual(["Programador"]);
  });

  it("o servidor MCP com chave so aparece depois de o servico a aceitar", async () => {
    expect(await owners("github")).toBeUndefined();
    await call("PUT", "/api/ai/vault/github", { value: "ghp-sentinela-dos-comandos-0123456789" });
    expect(await owners("github")).toBeUndefined();

    const store = new SqliteVaultKeyStore(ctx.database);
    for (const key of await store.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) await store.accept(key.id, new Date());

    expect(await owners("github")).toEqual(["Programador"]);
    expect(await owners("github", "bia")).toBeUndefined();
  });
});
