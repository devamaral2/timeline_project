import { expect, test } from "vitest";
import { ApiRequestError } from "@/lib/api/client-request";
import { machineFixture } from "@/test/fake-api/machines";
import { firstOnline, folderCrumbs, folderFacts, folderFailureText, folderInside, needsReplace, projectNameValid, suggestedProjectName } from "./folders";

test("o caminho cresce a partir da pasta pessoal, e a trilha volta por ele", () => {
  expect(folderInside("", "projetos")).toBe("projetos");
  expect(folderInside("projetos", "braid")).toBe("projetos/braid");
  expect(folderCrumbs("")).toEqual([{ name: "Pasta pessoal", path: "" }]);
  expect(folderCrumbs("projetos/braid")).toEqual([
    { name: "Pasta pessoal", path: "" }, { name: "projetos", path: "projetos" }, { name: "braid", path: "projetos/braid" },
  ]);
});

test("o nome sugerido é o da pasta, no limite de 60 caracteres, sem partir um emoji", () => {
  expect(suggestedProjectName("projetos/braid")).toBe("braid");
  expect(suggestedProjectName(`x/${"🌱".repeat(70)}`)).toBe("🌱".repeat(60));
  expect(projectNameValid("🌱".repeat(60))).toBe(true);
  expect(projectNameValid("a".repeat(61))).toBe(false);
  expect(projectNameValid("   ")).toBe(false);
});

test("começa no primeiro computador ligado", () => {
  const on = machineFixture({ id: "2" });
  expect(firstOnline([machineFixture({ online: false }), on])).toBe(on);
  expect(firstOnline([machineFixture({ online: false })])).toBeUndefined();
});

test("a linha da pasta diz o que ela é", () => {
  expect(folderFacts({ repository: false, project: null })).toBe("");
  expect(folderFacts({ repository: true, project: { name: "Braid" } })).toBe("Repositório git · Projeto Braid");
});

test("cada recusa tem o texto do contrato; o resto cai no texto geral", () => {
  const refused = (code: string) => new ApiRequestError("conflict", 409, "POST", "/x", code);
  expect(folderFailureText(refused("folder_not_found"))).toBe("Essa pasta não está mais no computador.");
  expect(folderFailureText(refused("toString"))).toBe("Não foi possível falar com o computador. Tente de novo.");
  expect(folderFailureText(new ApiRequestError("not_found", 404, "POST", "/x"))).toBe("Esse computador não está mais na sua lista.");
  expect(folderFailureText(new Error("x"))).toBe("Não foi possível falar com o computador. Tente de novo.");
  expect(needsReplace(refused("project_has_folder"))).toBe(true);
  expect(needsReplace(refused("folder_failed"))).toBe(false);
});
