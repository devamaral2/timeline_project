/**
 * Fixtures do sono enriquecido: as saídas de `sleepNightOf` do web (os estágios com a parte de cada um e os sinais da
 * noite) para entradas completas, parciais, com zeros e legadas, e as de `sleepComparisonOf` (o título, as pílulas dos
 * estágios, os valores da noite anterior e a frase de comparação). A porta Kotlin (`domain/artifact/SleepNight.kt`) é
 * conferida contra elas, campo a campo.
 */
import type { SleepData, SleepPreviousNight } from "../../../packages/contracts/src/artifacts/types/sleep-data";
import { sleepComparisonOf, sleepNightOf } from "../../../apps/web/src/lib/artifacts/sleep-night";

const LEGACY: SleepData = { trackedSleepTime: 450, score: 87 };

const CASES: SleepData[] = [
  // Completa.
  { ...LEGACY, bedtime: "01:44", wakeTime: "09:11", deepMinutes: 90, lightMinutes: 240, remMinutes: 100, awakeMinutes: 20, restingHeartRateBpm: 52, awakenings: 3 },
  // Parcial: só alguns estágios e sinais.
  { ...LEGACY, lightMinutes: 60, remMinutes: 60 },
  { ...LEGACY, deepMinutes: 60, awakenings: 3 },
  { ...LEGACY, wakeTime: "07:05" },
  // Com zeros: um estágio zerado entre outros, despertares zero, estágios que somam zero.
  { ...LEGACY, deepMinutes: 60, awakeMinutes: 0, awakenings: 0 },
  { ...LEGACY, remMinutes: 0 },
  { ...LEGACY, deepMinutes: 0, lightMinutes: 0, remMinutes: 0, awakeMinutes: 0, bedtime: "23:10" },
  // O Math.round do JS: a metade sobe.
  { ...LEGACY, deepMinutes: 1, lightMinutes: 7 },
  { ...LEGACY, deepMinutes: 1, lightMinutes: 1, remMinutes: 1 },
  // Minutos fracionados e FC decimal.
  { ...LEGACY, deepMinutes: 45.5, lightMinutes: 100.25, restingHeartRateBpm: 52.5, awakenings: 0 },
  // Legada: só tempo e nota.
  LEGACY,
];

const TODAY: SleepData = {
  trackedSleepTime: 195, score: 41, date: "2026-12-02", bedtime: "01:44", wakeTime: "05:01",
  deepMinutes: 48, lightMinutes: 104, remMinutes: 43, awakeMinutes: 2, restingHeartRateBpm: 75, awakenings: 0,
};
const night = (date: string, data: Partial<SleepData>): SleepPreviousNight => ({ date, data: { trackedSleepTime: 200, score: 40, date, ...data } });

/** Pares (noite, anterior) do comparativo: [noite, anterior | null]. */
const COMPARISONS: [SleepData, SleepPreviousNight | null][] = [
  // A noite do exemplo da spec, com a anterior de ontem.
  [TODAY, night("2026-12-01", { trackedSleepTime: 199, deepMinutes: 29, lightMinutes: 105, remMinutes: 41, awakeMinutes: 9, restingHeartRateBpm: 72, awakenings: 7 })],
  // Sem anterior: só o título.
  [TODAY, null],
  // A anterior não é ontem: a data no lugar de "ontem"; sem estágios, sem pílulas.
  [TODAY, night("2026-11-28", { trackedSleepTime: 360, score: 70, restingHeartRateBpm: 72, awakenings: 2 })],
  // Limite dos 5 minutos: 4 não ganha pílula, 5 ganha; zero é informado.
  [{ ...TODAY, lightMinutes: 104, remMinutes: 40, awakeMinutes: 0 }, night("2026-12-01", { lightMinutes: 100, remMinutes: 45, awakeMinutes: 9, deepMinutes: 48 })],
  // Horas na pílula: os dois lados com unidade quando algum chega a 60 min.
  [{ ...TODAY, lightMinutes: 150, deepMinutes: 104 }, night("2026-12-01", { lightMinutes: 240, deepMinutes: 45 })],
  // A anterior informa pouco: sem FC, despertares zero.
  [TODAY, night("2026-12-01", { awakenings: 0 })],
  // Duração fracionada e nota decimal na frase.
  [TODAY, night("2026-12-01", { trackedSleepTime: 437, score: 82.5 })],
  // Virada de mês e de ano: "ontem".
  [{ ...TODAY, date: "2027-01-01" }, night("2026-12-31", { awakenings: 1 })],
  // O título com as partes informadas: só a data, só a janela, só um horário, nenhum.
  [{ trackedSleepTime: 450, score: 87, date: "2026-12-06" }, null],
  [{ trackedSleepTime: 450, score: 87, bedtime: "23:10", wakeTime: "07:05" }, null],
  [{ trackedSleepTime: 450, score: 87, date: "2026-12-06", bedtime: "23:10" }, null],
  [{ trackedSleepTime: 450, score: 87, date: "2026-12-06", wakeTime: "07:05" }, null],
  [LEGACY, null],
  // Sem data na noite, a anterior não vale (a API não a manda; a regra também não a usa).
  [{ ...TODAY, date: undefined }, night("2026-12-01", { deepMinutes: 29 })],
];

export function sleepNightFixtures() {
  return {
    "sleep-night": {
      sleepNightOf: CASES.map((data) => ({ args: [data], result: sleepNightOf(data) })),
      sleepComparisonOf: COMPARISONS.map(([data, previous]) => ({ args: [data, previous], result: sleepComparisonOf(data, previous) })),
    },
  };
}
