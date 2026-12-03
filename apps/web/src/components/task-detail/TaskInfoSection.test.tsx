import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { taskFixture } from "@/test/fake-api/tasks";
import { TaskInfoSection } from "./TaskInfoSection";

const LONG_DESCRIPTION = [
  "Fechar o escopo da próxima entrega com foco em prazos de integração e revisar as decisões em aberto da última reunião de alinhamento.",
  "",
  "Conferir também a estimativa de horas enviada pela equipe de engenharia antes da ligação.",
  "Levar o comparativo de versões.",
  "Registrar os próximos passos.",
].join("\n");

test("a descrição longa aparece inteira, sem 'Ler mais'", () => {
  render(<TaskInfoSection userId="u1" task={taskFixture({ id: "t1", description: LONG_DESCRIPTION })} />);

  expect(screen.getByText(/Registrar os próximos passos/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /ler mais/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /ler menos/i })).not.toBeInTheDocument();
});

test("as tags saem como #tag em texto neutro, sem pílula", () => {
  render(<TaskInfoSection userId="u1" task={taskFixture({ id: "t1", tags: ["trabalho", "cliente"] })} />);

  const tags = screen.getByRole("list", { name: "Tags da tarefa" });
  expect(tags).toHaveTextContent("#trabalho");
  expect(tags).toHaveTextContent("#cliente");
  // Neutra: sem a cor de acento por tag (`--tag-hue`).
  for (const item of Array.from(tags.querySelectorAll("li"))) {
    expect(item.getAttribute("style") ?? "").not.toContain("hue");
  }
});
