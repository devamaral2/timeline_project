import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { RecordSection } from "./record-section";

const instants = { createdAt: "2026-09-14T14:48:00.000Z", updatedAt: "2026-09-14T15:00:00.000Z" };

test("o que uma execução criou diz 'Criado por uma execução' e leva à execução", () => {
  render(<RecordSection userId="u1" createdByRunId="01RUN" {...instants} />);

  const link = screen.getByRole("link", { name: "uma execução" });
  expect(link).toHaveAttribute("href", "/u1/execucoes/01RUN");
  expect(link.closest("div")).toHaveTextContent("Criado por");
});

test("sem execução de origem, o registro não mostra o link", () => {
  render(<RecordSection userId="u1" {...instants} />);

  expect(screen.queryByRole("link", { name: "uma execução" })).not.toBeInTheDocument();
});
