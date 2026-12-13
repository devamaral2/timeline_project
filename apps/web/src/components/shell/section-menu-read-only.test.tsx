import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { VIEW_MODE_STORAGE_KEY } from "@/lib/tasks/view-mode";
import { SectionMenu } from "./section-menu";

afterEach(() => {
  cleanup();
  setReadOnly(false);
  window.localStorage.removeItem(VIEW_MODE_STORAGE_KEY);
});

test("o visitante do link não tem a fileira Quem, e o modo guardado no navegador não acende o filtro", () => {
  window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, "agent");
  render(<SectionMenu id="menu" section="notes" title="Artefatos" open onClose={() => {}} />);
  expect(screen.getByRole("button", { name: "Agentes" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Limpar filtros" })).toBeTruthy();

  act(() => setReadOnly(true));

  expect(screen.queryByRole("button", { name: "Agentes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Limpar filtros" })).toBeNull();
});
