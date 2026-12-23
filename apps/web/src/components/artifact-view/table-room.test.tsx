import { readFileSync } from "node:fs";
import { join } from "node:path";
import { customArtifactView } from "@repo/generative-ui/view";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import GeneratedUi from "@/components/generative-ui/GeneratedUi";
import { ArtifactViewScreen } from "./ArtifactViewBlocks";
import { ServedArtifact } from "./artifact-view-harness";

/* A tabela dos tipos da pessoa e do chat pede espaco entre as colunas; a dos artefatos do app fica como sempre foi. */

test("a tabela de um tipo da pessoa tem as colunas afastadas, com barra ou sem", () => {
  const view = customArtifactView(
    {
      hue: 55,
      fields: [{ key: "aparelhos", label: "Aparelhos", type: "list", fields: [{ key: "nome", label: "Aparelho", type: "text" }, { key: "horas", label: "Horas por dia", type: "number" }, { key: "gasto", label: "Gasto", type: "number", unit: "kWh" }] }],
      layout: [{ type: "table", list: "aparelhos", columns: ["nome", "horas", "gasto"] }, { type: "table", list: "aparelhos", columns: ["nome", "gasto"], bar: "gasto" }],
    },
    { aparelhos: [{ nome: "Chuveiro", horas: 1, gasto: 120 }] },
  );
  render(<ArtifactViewScreen view={view} />);

  expect(screen.getAllByRole("table").map((table) => table.hasAttribute("data-roomy"))).toEqual([true, true]);
});

test("o atributo é o que afasta as colunas no CSS", () => {
  const css = readFileSync(join(__dirname, "artifact-view.module.css"), "utf8");

  expect(css).toMatch(/\.table\[data-roomy\] :is\(th, td\) \+ :is\(th, td\) \{ padding-left: 16px; \}/);
});

test("a tabela do chat também", () => {
  render(<GeneratedUi program={'root = Panel([Table(["Dia", "Horas", "kWh"], [["Seg", 1, 12]])])'} streaming={false} />);

  expect(screen.getByRole("table")).toHaveAttribute("data-roomy");
});

test("a das parciais do treino, dos artefatos do app, segue igual", () => {
  render(
    <ServedArtifact
      type="walking_running"
      data={{ activity: "walking", startedAt: "2027-03-02T07:00:00-03:00", finishedAt: "2027-03-02T07:40:00-03:00", durationSeconds: 2400, distanceMeters: 2500, splits: [{ distanceMeters: 1000, durationSeconds: 1000 }] }}
    />,
  );

  expect(screen.getByRole("table")).not.toHaveAttribute("data-roomy");
});
