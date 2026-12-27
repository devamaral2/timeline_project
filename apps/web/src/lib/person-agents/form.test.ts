import type { PersonAgentDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { agentDraft, createInput, draftErrors, limitName, NEW_DRAFT, refusal, updateInput, withTemplate } from "./form";

const agent = (patch: Partial<PersonAgentDto>): PersonAgentDto => ({
  id: "a1", kind: "receiver", origin: null, name: "Nutrição", icon: "apple", when: "Receitas", how: "", access: "organizador", features: null, skills: [], programs: null, model: null, ...patch,
});

test("o nome repetido ignora caixa, acento e espaços, conta os do app e não conta o próprio", () => {
  const agents = [agent({})];
  const named = (name: string, id: string | null = null) => draftErrors({ ...NEW_DRAFT, name, when: "x" }, id, agents).name;
  expect(named("  NUTRICAO ")).toBe("Já existe um agente com esse nome.");
  expect(named("roteador")).toBe("Já existe um agente com esse nome.");
  expect(named("Conversa")).toBe("Já existe um agente com esse nome.");
  expect(named("nutrição", "a1")).toBeUndefined();
  expect(named("   ")).toBe("Dê um nome ao agente.");
});

test("os limites contam pontos de código", () => {
  expect([...limitName("😀".repeat(31))]).toHaveLength(30);
  const long = draftErrors({ ...NEW_DRAFT, name: "A", when: "😀".repeat(201), how: "a".repeat(2001) }, null, []);
  expect(long).toEqual({
    when: '"Quando usar" tem no máximo 200 caracteres.',
    how: '"Como trabalhar" tem no máximo 2.000 caracteres.',
  });
});

test("vai no pedido só o que o tipo do agente tem, e o modelo só quando foi escolhido na ficha", () => {
  const checker = agentDraft(agent({ kind: "checker", origin: "checker", name: "Verificador", icon: "shield", access: null, model: { provider: "openrouter", model: "m", effort: "low" } }));
  expect(updateInput(checker)).toEqual({ name: "Verificador", icon: "shield" });
  expect(updateInput({ ...checker, model: null, modelChanged: true })).toEqual({ name: "Verificador", icon: "shield", model: null });
  expect(createInput({ ...NEW_DRAFT, name: " Viagens ", when: " Roteiros " })).toEqual({
    name: "Viagens", icon: "lightbulb", when: "Roteiros", how: "", access: "organizador", features: null, skills: [], programs: null,
  });
});

test("o que o agente pode usar vai no pedido, com o programa que ficou escrito no campo", () => {
  const draft = agentDraft(agent({ access: "coder", features: ["computer.terminal"], programs: ["git"] }));
  expect(updateInput({ ...draft, typedProgram: "docker " })).toMatchObject({ features: ["computer.terminal"], programs: ["git", "docker"] });
  expect(draftErrors({ ...draft, typedProgram: "git push" }, "a1", [])).toEqual({ program: "Escreva só o nome do programa, sem espaços nem pastas." });
  const example = withTemplate(draft, { name: "Treino", icon: "dumbbell", when: "Séries", how: "", access: "organizador" }, []);
  expect(example).toMatchObject({ features: null, programs: null, typedProgram: "" });
});

test("um pronto removido volta com a origem dele, e um exemplo depois a tira", () => {
  const picked = { ...NEW_DRAFT, model: { provider: "claude_code", model: "opus", effort: "high" as const } };
  const helper = withTemplate(picked, { origin: "helper", kind: "helper", name: "Subagente", icon: "bot", when: "Ajuda", how: "", access: null }, []);
  // O Subagente não roda no Claude (local): o modelo do rascunho sai.
  expect(helper).toMatchObject({ kind: "helper", origin: "helper", model: null });
  const example = withTemplate(helper, { name: "Treino", icon: "dumbbell", when: "Séries", how: "", access: "organizador" }, []);
  expect(example).toMatchObject({ kind: "receiver", origin: null, name: "Treino" });
});

test("cada recusa do servidor aparece no campo que a causou", () => {
  expect(refusal("agent_name_taken")).toEqual({ field: "name", text: "Já existe um agente com esse nome." });
  expect(refusal("agent_when_required")?.field).toBe("when");
  expect(refusal("agent_limit_reached")?.field).toBe("form");
  expect(refusal("model_key_missing")?.field).toBe("model");
  expect(refusal("outra_coisa")).toBeUndefined();
  expect(refusal("toString")).toBeUndefined();
});
