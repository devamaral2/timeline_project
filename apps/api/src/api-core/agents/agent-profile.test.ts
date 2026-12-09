import { describe, expect, test } from "vitest";
import { AGENT_PROFILE_NAMES } from "@repo/contracts";
import { loadAgentProfile, parseAgentProfile, profileAllows } from "./agent-profile";
import { ToolCatalog, UnknownToolError, type AgentTool } from "./agent-tool";
import { z } from "zod";

const VALID = [
  "---",
  "name: entidades",
  "label: Entidades",
  "tools: query_entities, apply_changes",
  "skills: planilha, resumo",
  "provider: openrouter",
  "model: google/gemini-4-neon",
  "effort: low",
  "maxModelCalls: 6",
  "timeoutMs: 150000",
  "maxCostUsd: 0.5",
  "users: owner",
  "---",
  "# Papel",
  "Você registra o que a pessoa conta.",
].join("\n");

describe("perfil de agente", () => {
  test("le o nome, o rotulo, as ferramentas, as skills, o modelo padrao, os tetos, quem usa e as instrucoes", () => {
    expect(parseAgentProfile(VALID, "entidades.md")).toEqual({
      name: "entidades",
      label: "Entidades",
      tools: ["query_entities", "apply_changes"],
      skills: ["planilha", "resumo"],
      model: { provider: "openrouter", model: "google/gemini-4-neon", effort: "low" },
      maxModelCalls: 6,
      timeoutMs: 150000,
      scheduledTimeoutMs: 150000,
      maxCostUsd: 0.5,
      users: "owner",
      instructions: "# Papel\nVocê registra o que a pessoa conta.",
    });
  });

  test("o teto da execucao agendada e proprio quando o perfil o diz, e o do chat quando nao diz", () => {
    const long = VALID.replace("timeoutMs: 150000", "timeoutMs: 150000\nscheduledTimeoutMs: 1800000");
    expect(parseAgentProfile(long, "entidades.md")).toMatchObject({ timeoutMs: 150000, scheduledTimeoutMs: 1800000 });
    expect(parseAgentProfile(VALID, "entidades.md").scheduledTimeoutMs).toBe(150000);
  });

  test("sem skills no frontmatter a lista e vazia", () => {
    expect(parseAgentProfile(VALID.replace("skills: planilha, resumo\n", "skills:\n"), "entidades.md").skills).toEqual([]);
  });

  test.each([
    ["sem frontmatter", "# so texto", "frontmatter ausente"],
    ["sem ferramentas", VALID.replace("tools: query_entities, apply_changes", "tools:"), "frontmatter invalido"],
    ["teto de idas zero", VALID.replace("maxModelCalls: 6", "maxModelCalls: 0"), "frontmatter invalido"],
    ["perfil que nao existe", VALID.replace("name: entidades", "name: inventado"), "frontmatter invalido"],
    ["instrucoes vazias", VALID.split("# Papel")[0] as string, "instrucoes vazias"],
  ])("recusa o arquivo %s", (_case, source, message) => {
    expect(() => parseAgentProfile(source, "entidades.md")).toThrow(message);
  });

  test("o nome do perfil e o do arquivo", () => {
    expect(() => parseAgentProfile(VALID, "outro.md")).toThrow('deve ser o nome do arquivo');
  });

  test("o perfil entidades do servidor tem exatamente as duas ferramentas e vale para todos", () => {
    const profile = loadAgentProfile("entidades");
    expect(profile.tools).toEqual(["query_entities", "apply_changes"]);
    expect(profile.users).toBe("all");
    expect(profile.maxModelCalls).toBeGreaterThan(0);
  });

  test("os perfis do dono recusam as outras contas", () => {
    expect(profileAllows({ users: "all" }, "u1", undefined)).toBe(true);
    expect(profileAllows({ users: "owner" }, "u1", "u1")).toBe(true);
    expect(profileAllows({ users: "owner" }, "u2", "u1")).toBe(false);
    expect(profileAllows({ users: "owner" }, "u1", undefined)).toBe(false);
  });
});

describe("os perfis de fabrica", () => {
  test("o rotulo de cada um e o que o web e o Android mostram", () => {
    const labels = Object.fromEntries(AGENT_PROFILE_NAMES.map((name) => [name, loadAgentProfile(name).label]));
    expect(labels).toEqual({
      entidades: "Entidades", refeicoes: "Refeições", email: "E-mail e treinos", whatsapp: "WhatsApp", geral: "Geral",
    });
  });
});

describe("catalogo de ferramentas", () => {
  const tool = (name: string): AgentTool => ({
    name, description: name, input: z.object({}), writes: false, execute: async () => ({ text: "" }),
  });

  test("entrega as ferramentas pedidas, na ordem pedida", () => {
    const catalog = new ToolCatalog([tool("a"), tool("b"), tool("c")]);
    expect(catalog.select(["c", "a"]).map((item) => item.name)).toEqual(["c", "a"]);
  });

  test("uma ferramenta fora do catalogo derruba a selecao", () => {
    expect(() => new ToolCatalog([tool("a")]).select(["a", "x"])).toThrow(UnknownToolError);
  });

  test("duas ferramentas com o mesmo nome derrubam o catalogo", () => {
    expect(() => new ToolCatalog([tool("a"), tool("a")])).toThrow("repetida");
  });
});
