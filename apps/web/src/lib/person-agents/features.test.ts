import { type AgentFeatureId, AGENT_PERMISSIONS, defaultFeaturesOf, type InstalledSkillDto, MAX_PROGRAMS, SUGGESTED_PROGRAMS } from "@repo/contracts";
import { expect, test } from "vitest";
import {
  type AgentLimits, ALL_ALLOWED, type FeatureItem, featureGroups, featureTabs, isSearching, permissionItems, programError, programItems, searchFeatures, showsPrograms, taggedGroups, withAnyProgram, withItems,
  withPermissionItem, withProgram, withTypedProgram,
} from "./features";

const limits = (patch: Partial<AgentLimits> = {}): AgentLimits => ({ access: "coder", ...ALL_ALLOWED, ...patch });
const counts = (patch: Partial<AgentLimits>) => Object.fromEntries(featureGroups(limits(patch), []).map(({ group, count }) => [group, count]));

const feature = (id: AgentFeatureId): FeatureItem => ({ id, label: "", hint: "", tags: [], condition: null, on: true, installed: false });
const withFeatures = <Draft extends AgentLimits>(draft: Draft, ids: AgentFeatureId[], on: boolean) => withItems(draft, ids.map(feature), on);

test("mostra só os grupos do acesso e conta o que está ligado", () => {
  expect(counts({ access: "organizador" })).toEqual({ "skills.planning": "Tudo ligado", app: "Tudo ligado", commands: "Tudo ligado" });
  expect(Object.keys(counts({ access: "researcher" }))).toEqual(["skills.internet", "skills.planning", "mcp", "app", "internet", "tools", "commands"]);
  expect(counts({ access: "coder", features: ["app.read", "app.tasks", "computer.read", "computer.write", "skill.tdd"] })).toEqual({
    "skills.internet": "Nada ligado", "skills.computer": "Nada ligado", "skills.code": "1 de 10", "skills.planning": "Nada ligado", "skills.conversation": "Nada ligado",
    mcp: "Nada ligado", app: "1 de 9", internet: "Nada ligado", computer: "2 de 5", tools: "Nada ligado", commands: "Nada ligado",
  });
  // O GitHub só entra na lista de quem mexe em código. O nome é o do servidor, como o agente o vê.
  const servers = (access: AgentLimits["access"]) => featureGroups(limits({ access }), []).find(({ group }) => group === "mcp")?.items.map((item) => item.label);
  expect(servers("researcher")).toEqual(["exa", "context7", "firecrawl"]);
  expect(servers("coder")).toEqual(["exa", "context7", "firecrawl", "github", "ai-memory"]);
});

test("uma aba por tipo, com a conta dela; a que o acesso não oferece some", () => {
  const tabs = (patch: Partial<AgentLimits>) => featureTabs(limits(patch), []).map(({ title, on, count }) => [title, on, count]);
  expect(tabs({ access: "organizador" })).toEqual([["Skills", 2, "Tudo ligado"], ["Ferramentas", 9, "Tudo ligado"], ["Comandos", 2, "Tudo ligado"]]);
  expect(tabs({ features: ["skill.tdd", "mcp.exa", "mcp.github"] })).toEqual([
    ["Skills", 1, "1 de 25"], ["MCP", 2, "2 de 5"], ["Ferramentas", 0, "Nada ligado"], ["Comandos", 0, "Nada ligado"],
  ]);
});

const tab = (key: string, patch: Partial<AgentLimits> = {}) => featureTabs(limits(patch), []).find((entry) => entry.tab === key)!;
const ids = (entries: readonly { items: readonly FeatureItem[] }[]) => entries.flatMap(({ items }) => items.map(({ id }) => id));

test("as tags vão da mais usada à menos, só em lista longa, e filtram contando de novo", () => {
  expect(tab("skills").tags.slice(0, 3)).toEqual(["issues", "docs", "github"]);
  expect(tab("tools").tags).toContain("tarefas");
  // Uma lista curta se lê de uma vez.
  expect(tab("mcp").tags).toEqual([]);
  expect(tab("skills", { access: "organizador" }).tags).toEqual([]);

  const github = taggedGroups(tab("skills", { features: ["skill.pr"] }).groups, "github");
  expect(github.map(({ group, count, allOn }) => [group, count, allOn])).toEqual([["skills.code", "1 de 2", false], ["skills.planning", "Nada ligado", false]]);
  expect(ids(github)).toEqual(["skill.code-review", "skill.pr", "skill.triage"]);
  // "Ligar tudo" com a tag escolhida só liga o que está à vista.
  const draft = withItems(limits({ features: ["skill.pr"] }), github[0]!.items, true);
  expect(draft.features).toEqual(["skill.code-review", "skill.pr"]);
});

test("a busca olha todas as abas: nome, descrição, tag e grupo, sem acento e com todas as palavras", () => {
  const found = (query: string, patch: Partial<AgentLimits> = {}) => searchFeatures(featureTabs(limits(patch), []), query);
  expect(found("github").map(({ title, items }) => [title, items.map(({ label }) => label)])).toEqual([["Skills", ["code-review", "pr", "triage"]], ["MCP", ["github"]]]);
  expect(ids(found("CRIAR  serie"))).toEqual(["app.recurrences"]);
  expect(ids(found("#memória"))).toEqual(ids(found("memoria")));
  expect(ids(found("/email"))).toEqual(["command.email"]);
  expect(ids(found("computador"))).toEqual(expect.arrayContaining(["computer.read", "skill.wizard"]));
  expect(found("nada parecido")).toEqual([]);
  // Só o que as permissões do agente oferecem.
  expect(found("firecrawl", { access: "organizador" })).toEqual([]);
  expect(["", "  ", "#", " / "].map(isSearching)).toEqual([false, false, false, false]);
  expect(isSearching("#a")).toBe(true);
});

const lit = (draft: AgentLimits) => permissionItems(draft).filter(({ on }) => on).map(({ id }) => id);

test("as cinco permissões, na ordem da ficha: apagar só liga quem quiser", () => {
  expect(permissionItems(limits()).map(({ id }) => id)).toEqual(["write", "delete", "read", "internet", "files"]);
  expect(lit(limits())).toEqual(["write", "read", "internet", "files"]);
  expect(lit(limits({ access: "researcher" }))).toEqual(["write", "read", "internet"]);
  expect(lit(limits({ access: "organizador" }))).toEqual(["write", "read"]);
});

test("a permissão e os interruptores de baixo andam juntos, e o resto do rascunho fica", () => {
  const off = withFeatures(limits({ access: "organizador", skills: ["s1"] }), ["app.projects"], false);
  const online = withPermissionItem(off, "internet", true);
  expect(online).toMatchObject({ access: "researcher", skills: ["s1"] });
  expect(online.features).toEqual(defaultFeaturesOf("researcher").filter((id) => id !== "app.projects"));

  // Desligar o último recurso apaga a permissão; ligar um a acende, sem tirar o grupo da tela no meio.
  const last = withFeatures(limits({ access: "researcher", features: ["web.read"] }), ["web.read"], false);
  expect(lit(last)).toEqual([]);
  expect(last.access).toBe("researcher");
  expect(lit(withFeatures(last, ["web.read"], true))).toEqual(["internet"]);
});

test("consultar e apagar são só permissões: \"Ligar tudo\" nunca liga apagar", () => {
  const app = featureGroups(limits({ access: "organizador" }), []).find(({ group }) => group === "app")!;
  expect(app.items.map(({ id }) => id)).not.toContain("app.read");
  expect(app.items.map(({ id }) => id)).not.toContain("app.delete");
  const all = withItems(withItems(limits({ access: "organizador" }), app.items, false), app.items, true);
  expect(lit(all)).toEqual(["write", "read"]);
  expect(AGENT_PERMISSIONS.every(({ id }) => lit(withPermissionItem(limits(), id, true)).includes(id))).toBe(true);
});

test("os programas aparecem com o terminal ou a tela ligados", () => {
  expect(showsPrograms(limits())).toBe(true);
  expect(showsPrograms(limits({ features: ["computer.desktop"] }))).toBe(true);
  expect(showsPrograms(limits({ features: ["computer.read"] }))).toBe(false);
  expect(showsPrograms(limits({ access: "researcher" }))).toBe(false);
});

test("escolher os programas começa pelos sugeridos, e os escritos pela pessoa ficam no fim", () => {
  const chosen = withAnyProgram(limits(), false);
  expect(chosen.programs).toEqual([...SUGGESTED_PROGRAMS]);
  expect(withAnyProgram(chosen, false)).toBe(chosen);
  expect(withAnyProgram(chosen, true).programs).toBeNull();
  const own = withTypedProgram({ ...withProgram(chosen, "git", false), typedProgram: " docker " });
  expect(own.typedProgram).toBe("");
  expect(programItems(own.programs ?? []).at(-1)).toEqual({ name: "docker", on: true });
  expect(programItems(own.programs ?? [])[0]).toEqual({ name: "git", on: false });
});

test("o que não é o nome de um programa fica no campo com o erro", () => {
  const typed = (typedProgram: string, patch: Partial<AgentLimits> = {}) => limits({ programs: ["git"], typedProgram, ...patch });
  for (const text of ["git status", "/bin/sh", "a;b"]) {
    expect(programError(typed(text)), text).toBe("Escreva só o nome do programa, sem espaços nem pastas.");
    expect(withTypedProgram(typed(text)).typedProgram).toBe(text);
  }
  expect(programError(typed("  "))).toBeUndefined();
  expect(withTypedProgram(typed("git")).programs).toEqual(["git"]);
  const full = Array.from({ length: MAX_PROGRAMS }, (_, index) => `p${index}`);
  expect(programError(typed("mais", { programs: full }))).toBe("São no máximo 60 programas.");
  expect(programError(typed("p1", { programs: full }))).toBeUndefined();
  // Com o campo fora da tela, o que ficou escrito não impede de salvar.
  expect(programError(typed("a b", { access: "organizador" }))).toBeUndefined();
  expect(programError(typed("a b", { programs: null }))).toBeUndefined();
});

test("as skills da pessoa têm o grupo delas, o primeiro, desligadas até ela ligar", () => {
  const skill = (id: string, needsComputer = false): InstalledSkillDto => ({ id, name: `skill-${id}`, description: "d", source: "a/b", url: "u", onlyWhenAsked: false, needsComputer });
  const installed = [skill("s1"), skill("s2", true)];
  const own = (draft: AgentLimits) => featureGroups(draft, installed)[0]!;
  const draft = limits({ access: "organizador" });

  expect(featureGroups(draft, [])[0]?.group).toBe("skills.planning");
  // A que traz programas só aparece para quem usa os arquivos do container.
  expect(own(draft)).toMatchObject({ group: "skills.own", label: "Suas", count: "Nada ligado", items: [{ id: "s1", on: false, condition: null, tags: [] }] });
  expect(own(limits()).items.map(({ id }) => id)).toEqual(["s1", "s2"]);
  expect(featureTabs(draft, installed)[0]).toMatchObject({ tab: "skills", count: "2 de 3" });
  // O que só vale a pedido ou com a tela diz isso, a do app e a instalada.
  const conditions = Object.fromEntries(featureGroups(limits(), [{ ...skill("s3"), onlyWhenAsked: true }]).flatMap(({ items }) => items).map(({ id, condition }) => [id, condition]));
  expect(conditions).toMatchObject({ s3: "asked", "skill.grilling": null, "skill.to-questionnaire": "asked", "skill.agent-desktop": "desktop" });

  // Mexer só nas da pessoa não ajusta os recursos do app.
  const all = withItems(draft, own(draft).items, true);
  expect(all).toMatchObject({ features: null, skills: ["s1"] });
  expect(own(all).allOn).toBe(true);
  expect(withItems(all, own(all).items, false)).toMatchObject({ features: null, skills: [] });
  // Uma dela e uma do app de uma vez, como numa busca.
  const mixed = withItems(all, featureTabs(all, installed)[0]!.groups.flatMap(({ items }) => items), false);
  expect(mixed.skills).toEqual([]);
  expect(mixed.features).not.toContain("skill.grilling");
});
