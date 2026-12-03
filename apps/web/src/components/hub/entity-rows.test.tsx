import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { EntityRows, requestEntityRef } from "./entity-rows";

test("renderiza cápsula de tipo para artefatos e glifo neutro para tarefas", () => {
  const entities = [
    requestEntityRef({ kind: "task", id: "t1", name: "Treino de força", operation: "update", linkedTo: [] }),
    requestEntityRef({
      kind: "artifact",
      id: "a1",
      name: "Manchetes de IA",
      artifactType: "news",
      operation: "create",
      linkedTo: [],
    }),
    requestEntityRef({
      kind: "artifact",
      id: "a2",
      name: "Aula de Kotlin",
      artifactType: "youtube_transcript",
      operation: "create",
      linkedTo: [],
    }),
  ];

  render(<EntityRows entities={entities} entityHref={(e) => `/u/${e.kind}/${e.id}`} />);

  const list = screen.getByRole("list", { name: "Registros desta resposta" });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(3);

  // Tarefa: sem cápsula role="img"
  expect(within(items[0]).queryByRole("img")).toBeNull();
  expect(within(items[0]).getByText("Treino de força")).toBeInTheDocument();
  expect(within(items[0]).getByText("Tarefa alterada")).toBeInTheDocument();

  // Artefato news: cápsula com rótulo "Notícias"
  expect(within(items[1]).getByRole("img", { name: "Notícias" })).toBeInTheDocument();
  expect(within(items[1]).getByText("Manchetes de IA")).toBeInTheDocument();

  // Artefato youtube_transcript: cápsula com rótulo "Transcrição"
  expect(within(items[2]).getByRole("img", { name: "Transcrição" })).toBeInTheDocument();
  expect(within(items[2]).getByText("Aula de Kotlin")).toBeInTheDocument();
});
