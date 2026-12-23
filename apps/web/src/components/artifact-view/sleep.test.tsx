import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { SleepData, SleepPreviousNight } from "@repo/contracts";
import { SleepNote } from "./artifact-view-harness";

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

const datedNight: SleepData = { ...complete, date: "2026-12-02" };
const yesterday: SleepPreviousNight = {
  date: "2026-12-01",
  data: { trackedSleepTime: 199, score: 40, date: "2026-12-01", deepMinutes: 29, lightMinutes: 105, remMinutes: 41, awakeMinutes: 9, restingHeartRateBpm: 72, awakenings: 7 },
};

test("a noite com data abre com o título: dia da semana, data e a janela de sono", () => {
  render(<SleepNote data={datedNight} previousNight={null} agendaMinutes={null} />);

  expect(screen.getByRole("heading", { level: 2, name: "Quarta, 2 de dezembro · 01:44 → 05:01" })).toBeInTheDocument();
});

test("o título só tem as partes informadas, e a noite antiga não tem título", () => {
  const { rerender } = render(<SleepNote data={{ ...legacy, date: "2026-12-02" }} previousNight={null} agendaMinutes={null} />);
  expect(screen.getByRole("heading", { level: 2, name: "Quarta, 2 de dezembro" })).toBeInTheDocument();

  rerender(<SleepNote data={{ ...legacy, bedtime: "01:44", wakeTime: "05:01" }} previousNight={null} agendaMinutes={null} />);
  expect(screen.getByRole("heading", { level: 2, name: "01:44 → 05:01" })).toBeInTheDocument();

  rerender(<SleepNote data={legacy} previousNight={null} agendaMinutes={null} />);
  expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
});

test("com a noite anterior, os estágios que mudaram ganham a pílula e os outros não", () => {
  render(<SleepNote data={datedNight} previousNight={yesterday} agendaMinutes={null} />);

  const rows = within(screen.getByRole("region", { name: "Estágios do sono" })).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Profundo↑ 29 → 48 min48 min24%",
    "Leve1 h 4453%",
    "REM43 min22%",
    "Acordado↓ 9 → 2 min2 min1%",
  ]);
});

test("a FC de repouso e os despertares mostram o valor de ontem, e a frase diz com qual noite compara", () => {
  render(<SleepNote data={datedNight} previousNight={yesterday} agendaMinutes={null} />);

  const signals = screen.getByRole("region", { name: "Sinais da noite" });
  expect(within(signals).getByText("FC de repouso").parentElement).toHaveTextContent("75 bpmontem: 72 bpm");
  expect(within(signals).getByText("Despertares").parentElement).toHaveTextContent("0ontem: 7");
  expect(within(signals).getByText("Deitou").parentElement).not.toHaveTextContent("ontem");
  expect(screen.getByText("Comparando com 01/12 (3h 19min, nota 40).")).toBeInTheDocument();
});

test("a noite anterior que não é ontem mostra a data no lugar de 'ontem'", () => {
  const older: SleepPreviousNight = { date: "2026-11-28", data: { trackedSleepTime: 360, score: 70, date: "2026-11-28", restingHeartRateBpm: 72, awakenings: 2 } };
  render(<SleepNote data={datedNight} previousNight={older} agendaMinutes={null} />);

  const signals = screen.getByRole("region", { name: "Sinais da noite" });
  expect(within(signals).getByText("FC de repouso").parentElement).toHaveTextContent("em 28/11: 72 bpm");
  expect(within(signals).getByText("Despertares").parentElement).toHaveTextContent("em 28/11: 2");
  expect(screen.getByText("Comparando com 28/11 (6h, nota 70).")).toBeInTheDocument();
  expect(screen.queryByText(/ontem/)).not.toBeInTheDocument();
});

test("sem noite anterior não há pílula, valor de ontem nem frase quebrados", () => {
  render(<SleepNote data={datedNight} previousNight={null} agendaMinutes={null} />);

  expect(screen.queryByText(/→ \d+ min/)).not.toBeInTheDocument();
  expect(screen.queryByText(/ontem/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Comparando com/)).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
});

test("a noite antiga, sem data, ignora uma anterior que viesse mesmo assim", () => {
  render(<SleepNote data={complete} previousNight={yesterday} agendaMinutes={null} />);

  expect(screen.queryByText(/Comparando com/)).not.toBeInTheDocument();
  expect(screen.queryByText(/ontem/)).not.toBeInTheDocument();
});
