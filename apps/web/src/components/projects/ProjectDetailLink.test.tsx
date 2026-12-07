import { render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { projectFixture } from "@/test/project-fixture";
import { ProjectDetailLink } from "./ProjectDetailLink";

const project = projectFixture("p2", "Casa");
afterEach(() => setReadOnly(false));

test("a linha do projeto abre os detalhes dele e leva de onde se saiu", () => {
  render(<ProjectDetailLink userId="user-1" project={project} from="/user-1/tarefas/t1" />);

  expect(screen.getByRole("link", { name: "Abrir o projeto Casa" })).toHaveAttribute(
    "href", "/user-1/projetos/p2?de=%2Fuser-1%2Ftarefas%2Ft1",
  );
});

test("o visitante do link da agenda vê a linha sem o link", () => {
  setReadOnly(true);
  render(<ProjectDetailLink userId="user-1" project={project} from="/user-1/tarefas/t1" />);

  expect(screen.getByText("Casa")).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
