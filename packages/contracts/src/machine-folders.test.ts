import { describe, expect, it } from "vitest";
import { MAX_MACHINE_FOLDER_NAME, MAX_MACHINE_FOLDER_PATH, MAX_MACHINE_FOLDERS, machineFolderPathValid } from "./machine-folders";
import { machineFolderAnswerSchema, machineFoldersInputSchema, machineOrderSchema, openMachineFolderInputSchema } from "./schemas";

const folder = (name: string) => ({ name, repository: false, projectId: null });
const answer = (folders: unknown[]) => ({ result: "folders", repository: false, projectId: null, folders, truncated: false });

describe("o caminho de uma pasta do computador", () => {
  it.each(["", "projetos", "projetos/braid", "Área de Trabalho/meu app", "a..b"])("aceita %j", (path) => {
    expect(machineFolderPathValid(path)).toBe(true);
  });

  it.each([
    "/etc", "..", "../outra", "projetos/../../etc", "projetos/..", ".ssh", "projetos/.git", "~", "~/projetos", "projetos/", "projetos//braid", "./projetos",
    "C:\\Users", "a\u0000b", "a\nb", "x".repeat(MAX_MACHINE_FOLDER_NAME + 1), "abc/".repeat(MAX_MACHINE_FOLDER_PATH / 4) + "a",
  ])("recusa %j", (path) => {
    expect(machineFolderPathValid(path)).toBe(false);
    expect(machineFoldersInputSchema.safeParse({ path }).success).toBe(false);
  });

  it("a pasta pessoal se le, mas nao se abre nem se liga", () => {
    expect(machineFoldersInputSchema.safeParse({ path: "" }).success).toBe(true);
    expect(openMachineFolderInputSchema.safeParse({ path: "", name: "casa" }).success).toBe(false);
    const link = { id: "00000000-0000-4000-8000-000000000001", kind: "link_folder", projectId: "p", replace: false };
    expect(machineOrderSchema.safeParse({ ...link, path: "" }).success).toBe(false);
    expect(machineOrderSchema.safeParse({ ...link, path: "braid" }).success).toBe(true);
  });
});

describe("a resposta do app", () => {
  it("nao tem onde levar caminho inteiro, pasta oculta nem campo a mais", () => {
    expect(machineFolderAnswerSchema.safeParse(answer([folder("braid")])).success).toBe(true);
    for (const name of ["/home/ana/braid", ".ssh", "..", "a/b", ""]) expect(machineFolderAnswerSchema.safeParse(answer([folder(name)])).success).toBe(false);
    expect(machineFolderAnswerSchema.safeParse(answer([{ ...folder("braid"), path: "/home/ana/braid" }])).success).toBe(false);
    expect(machineFolderAnswerSchema.safeParse({ ...answer([]), home: "/home/ana" }).success).toBe(false);
  });

  it("tem teto de pastas", () => {
    expect(machineFolderAnswerSchema.safeParse(answer(Array.from({ length: MAX_MACHINE_FOLDERS + 1 }, (_, n) => folder(`p${n}`)))).success).toBe(false);
  });
});
