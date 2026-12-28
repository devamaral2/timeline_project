import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultFeaturesOf } from "@repo/contracts";
import { sql } from "@repo/sqlite";
import { createPersonAgent, readPersonAgents, removePersonAgent, updatePersonAgent } from "../../person-agents/services/person-agents";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { SqlitePersonAgentStore } from "../person-agents/sqlite-person-agent.store";

let ctx: SqliteTestContext;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
});

afterAll(async () => {
  await ctx.stop();
});

describe("a primeira carga dos agentes", () => {
  it("duas leituras ao mesmo tempo criam cada pronto uma vez", async () => {
    const store = new SqlitePersonAgentStore(ctx.database);

    const [first, second] = await Promise.all([readPersonAgents(store, "ana"), readPersonAgents(store, "ana")]);

    expect(first.agents.map((agent) => agent.name)).toEqual(["Programador", "Pesquisador", "Revisor", "Verificador", "Subagente"]);
    expect(second).toEqual(first);
  });
});

describe("o que o agente pode usar", () => {
  const store = () => new SqlitePersonAgentStore(ctx.database);
  const find = async (userId: string, name: string) => {
    const found = (await readPersonAgents(store(), userId)).agents.find((agent) => agent.name === name);
    if (!found) throw new Error(`no agent ${name}`);
    return found;
  };
  const input = { name: "Mercado", icon: "apple", when: "Compras" } as const;

  it("nasce sem ajuste, guarda o que veio cortado no acesso e volta igual do banco", async () => {
    const plain = await createPersonAgent(store(), "bia", input);
    const limited = await createPersonAgent(store(), "bia", { ...input, name: "Feira", access: "organizador", features: ["computer.terminal", "app.tasks", "app.read"], programs: ["git", "ls", "git"] });

    expect(plain).toMatchObject({ features: null, programs: null });
    expect(limited).toMatchObject({ features: ["app.read", "app.tasks"], programs: ["git", "ls"] });
    expect(await find("bia", "Feira")).toEqual(limited);
  });

  it("mudar outro campo nao mexe no ajuste; mudar o acesso guarda o que estava desligado; null religa tudo", async () => {
    const { id } = await find("carla", "Revisor");
    const limited = defaultFeaturesOf("organizador").filter((feature) => feature !== "app.projects");
    await updatePersonAgent(store(), "carla", id, { features: limited, programs: [] });

    expect(await updatePersonAgent(store(), "carla", id, { how: "Seja breve." })).toMatchObject({ features: limited, programs: [] });
    expect((await updatePersonAgent(store(), "carla", id, { access: "coder" })).features).toEqual(defaultFeaturesOf("coder").filter((feature) => feature !== "app.projects"));
    expect(await updatePersonAgent(store(), "carla", id, { features: null, programs: null })).toMatchObject({ features: null, programs: null });
  });

  it("quem trabalha por tras nao tem ajuste, venha o que vier", async () => {
    const { id } = await find("davi", "Subagente");

    expect(await updatePersonAgent(store(), "davi", id, { features: ["app.read"], programs: ["git"] })).toMatchObject({ access: null, features: null, programs: null });
  });

  it("o pronto removido volta sem o ajuste", async () => {
    const { id } = await find("edu", "Revisor");
    await updatePersonAgent(store(), "edu", id, { features: [], programs: [] });
    await removePersonAgent(store(), "edu", id);

    const back = await createPersonAgent(store(), "edu", { name: "Revisor", icon: "glasses", origin: "reviewer" });

    expect(back).toMatchObject({ id, features: null, programs: null });
  });

  it("as skills instaladas que ele usa ficam guardadas, e trocar o acesso nao mexe nelas", async () => {
    const { id, skills } = await find("gabi", "Programador");
    expect(skills).toEqual([]);
    await updatePersonAgent(store(), "gabi", id, { skills: ["s1", "s2", "s1"] });

    expect(await updatePersonAgent(store(), "gabi", id, { access: "organizador" })).toMatchObject({ skills: ["s1", "s2"] });
    expect((await find("gabi", "Programador")).skills).toEqual(["s1", "s2"]);
    await removePersonAgent(store(), "gabi", id);
    expect((await createPersonAgent(store(), "gabi", { name: "Programador", icon: "code", origin: "programmer" })).skills).toEqual([]);
    expect(await updatePersonAgent(store(), "gabi", (await find("gabi", "Subagente")).id, { skills: ["s1"] })).toMatchObject({ skills: [] });
  });

  it("um recurso que saiu do app deixa de contar, sem derrubar a leitura", async () => {
    const { id } = await find("fabi", "Revisor");
    await ctx.database.execute(sql`UPDATE person_agents SET features = '["app.read","app.aposentado"]' WHERE id = ${id}`);

    expect((await find("fabi", "Revisor")).features).toEqual(["app.read"]);
  });
});
