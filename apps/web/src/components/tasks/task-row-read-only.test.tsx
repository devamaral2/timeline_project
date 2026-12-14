import type { TaskCardDto } from "@repo/contracts";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { projectFixture } from "@/test/project-fixture";
import { TaskRow } from "./task-row";

afterEach(() => {
  cleanup();
  setReadOnly(false);
});

const card = {
  id: "t1", actor: "human", kind: "common", status: "todo", priority: "medium", name: "Comprar pão", description: "",
  project: projectFixture("p", "diario", true), longRunning: false, notifyOffsetsMinutes: [], tags: [],
  artifactTypes: [], revision: 1, createdAt: "2026-11-29T10:00:00.000Z", updatedAt: "2026-11-29T10:00:00.000Z",
} as TaskCardDto;

test("o visitante vê o status da tarefa e a linha não desliza", () => {
  const { container } = render(<ul><TaskRow card={card} userId="owner" now={new Date("2026-11-29T12:00:00.000Z")} /></ul>);
  expect(screen.getByRole("img", { name: "Em aberto" })).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();

  act(() => setReadOnly(true));

  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("link", { name: /Comprar pão/ })).toBeTruthy();
  expect(container.querySelector("[data-variant='task']")).toBeTruthy();
});
