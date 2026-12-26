import { featuresOf, MAX_PROGRAMS, SUGGESTED_PROGRAMS } from "@repo/contracts";
import { expect, test } from "vitest";
import {
  type AgentLimits, ALL_ALLOWED, featureGroups, programError, programItems, showsPrograms, withAccess, withAnyProgram, withFeatures, withProgram, withTypedProgram,
} from "./features";

const limits = (patch: Partial<AgentLimits> = {}): AgentLimits => ({ access: "coder", ...ALL_ALLOWED, ...patch });
const counts = (patch: Partial<AgentLimits>) => Object.fromEntries(featureGroups(limits(patch)).map(({ group, count }) => [group, count]));

test("mostra só os grupos do acesso e conta o que está ligado", () => {
  expect(counts({ access: "organizador" })).toEqual({ app: "Tudo ligado", commands: "Tudo ligado" });
  expect(Object.keys(counts({ access: "researcher" }))).toEqual(["app", "internet", "tools", "skills", "commands"]);
  expect(counts({ access: "coder", features: ["app.read", "computer.read", "computer.write"] })).toEqual({
    app: "1 de 10", internet: "Nada ligado", tools: "Nada ligado", skills: "Nada ligado", computer: "2 de 5", commands: "Nada ligado",
  });
  // O GitHub só entra na lista de quem mexe em código.
  expect(featureGroups(limits({ access: "researcher" })).find(({ group }) => group === "tools")?.items.map((item) => item.label)).not.toContain("GitHub");
});

test("desligar um recurso guarda os outros, e religar o último volta a ser tudo", () => {
  const off = withFeatures(limits({ access: "organizador" }), ["app.projects"], false);
  expect(off.features).toEqual(featuresOf("organizador").filter((id) => id !== "app.projects"));
  expect(withFeatures(off, ["app.projects"], true).features).toBeNull();
});

test("trocar o acesso guarda o que estava desligado", () => {
  const off = withFeatures(limits({ access: "organizador" }), ["app.projects"], false);
  expect(withAccess(off, "researcher").features).toEqual(featuresOf("researcher").filter((id) => id !== "app.projects"));
  expect(withAccess(limits(), "organizador").features).toBeNull();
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
