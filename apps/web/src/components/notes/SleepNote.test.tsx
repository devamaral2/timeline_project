import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { SleepData } from "@repo/contracts";
import { SleepNote } from "./NoteBody";

const legacy: SleepData = { trackedSleepTime: 195, score: 41 };
const complete: SleepData = {
  ...legacy,
  bedtime: "01:44",
  wakeTime: "05:01",
  deepMinutes: 48,
  lightMinutes: 104,
  remMinutes: 43,
  awakeMinutes: 2,
  restingHeartRateBpm: 75,
  awakenings: 0,
};

test("uma noite completa mostra métricas, estágios com duração e percentual e os sinais da noite", () => {
  render(<SleepNote data={complete} agendaMinutes={197} />);

  expect(screen.getByRole("img", { name: "Pontuação do sono: 41 de 100" })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Tempo registrado: 3 h 15" })).toBeInTheDocument();

  const stages = screen.getByRole("region", { name: "Estágios do sono" });
  const rows = within(stages).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Profundo48 min24%",
    "Leve1 h 4453%",
    "REM43 min22%",
    "Acordado2 min1%",
  ]);

  const signals = screen.getByRole("region", { name: "Sinais da noite" });
  const fact = (name: string) => within(signals).getByText(name).parentElement;
  expect(fact("Deitou")).toHaveTextContent("01:44");
  expect(fact("Acordou")).toHaveTextContent("05:01");
  expect(fact("FC de repouso")).toHaveTextContent("75 bpm");
  expect(fact("Despertares")).toHaveTextContent("0");

  expect(screen.getByText("Registrado pelo app de sono. Na agenda, a tarefa durou 3 h 17.")).toBeInTheDocument();
});

test("uma noite parcial mostra só os estágios e sinais informados", () => {
  render(<SleepNote data={{ ...legacy, deepMinutes: 60, awakenings: 3 }} agendaMinutes={null} />);

  const stages = screen.getByRole("region", { name: "Estágios do sono" });
  expect(within(stages).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Profundo1 h100%"]);

  const signals = screen.getByRole("region", { name: "Sinais da noite" });
  expect(within(signals).getByText("Despertares").parentElement).toHaveTextContent("3");
  expect(within(signals).queryByText("Deitou")).not.toBeInTheDocument();
  expect(within(signals).queryByText("Acordou")).not.toBeInTheDocument();
  expect(within(signals).queryByText("FC de repouso")).not.toBeInTheDocument();
});

test("estágios só com sinais ausentes não abrem a seção de sinais, e vice-versa", () => {
  const { rerender } = render(<SleepNote data={{ ...legacy, bedtime: "23:10" }} agendaMinutes={null} />);
  expect(screen.queryByRole("region", { name: "Estágios do sono" })).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Sinais da noite" })).toBeInTheDocument();

  rerender(<SleepNote data={{ ...legacy, remMinutes: 60 }} agendaMinutes={null} />);
  expect(screen.queryByRole("region", { name: "Sinais da noite" })).not.toBeInTheDocument();
  const stages = screen.getByRole("region", { name: "Estágios do sono" });
  expect(within(stages).getByRole("listitem")).toHaveTextContent("REM1 h100%");
});

test("com todos os estágios informados em zero não há seção de estágios", () => {
  render(<SleepNote data={{ ...legacy, deepMinutes: 0, remMinutes: 0 }} agendaMinutes={null} />);

  expect(screen.queryByRole("region", { name: "Estágios do sono" })).not.toBeInTheDocument();
  expect(screen.queryByText("Estágios do sono")).not.toBeInTheDocument();
});

test("uma noite legada, só com tempo e nota, não tem seções vazias", () => {
  render(<SleepNote data={legacy} agendaMinutes={null} />);

  expect(screen.getByRole("img", { name: "Pontuação do sono: 41 de 100" })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Tempo registrado: 3 h 15" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Estágios do sono" })).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Sinais da noite" })).not.toBeInTheDocument();
  expect(screen.queryByText("Estágios do sono")).not.toBeInTheDocument();
  expect(screen.queryByText("Sinais da noite")).not.toBeInTheDocument();
  expect(screen.queryByText("bpm")).not.toBeInTheDocument();
});
