import { expect, test } from "vitest";
import { projectBackLink, projectDetailHref } from "./project-origin";

test("o endereço do projeto leva de onde se saiu", () => {
  expect(projectDetailHref("user-1", "p1", "/user-1/notas/a1")).toBe("/user-1/projetos/p1?de=%2Fuser-1%2Fnotas%2Fa1");
});

test("o voltar leva à tarefa ou ao artefato de onde se veio", () => {
  expect(projectBackLink("user-1", "/user-1/tarefas/t1")).toEqual({ href: "/user-1/tarefas/t1", label: "Voltar para a tarefa" });
  expect(projectBackLink("user-1", "/user-1/notas/a1")).toEqual({ href: "/user-1/notas/a1", label: "Voltar para o artefato" });
  expect(projectBackLink("user-1", "/user-1/projetos")).toEqual({ href: "/user-1/projetos", label: "Voltar para Projetos" });
});

test.each([
  undefined, "", "https://example.com/user-1/tarefas/t1", "//example.com/tarefas/t1", "javascript:alert(1)",
  "/user-2/tarefas/t1", "/user-1/tarefas", "/user-1/tarefas/t1/editar", "/user-1/ajustes/t1", "/user-1/tarefas/..", "/user-2/projetos", "/user-1/projetos/x",
])("recusa a origem %j e volta à lista de tarefas", (from) => {
  expect(projectBackLink("user-1", from)).toEqual({ href: "/user-1/tarefas", label: "Voltar para Tarefas" });
});
