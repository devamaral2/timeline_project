/**
 * Fixtures do sono enriquecido: as saídas de `sleepNightOf` do web (os estágios com a parte de cada um e os sinais da
 * noite) para entradas completas, parciais, com zeros e legadas. A porta Kotlin (`domain/artifact/SleepNight.kt`) é
 * conferida contra elas, campo a campo.
 */
import type { SleepData } from "../../../packages/contracts/src/artifacts/types/sleep-data";
import { sleepNightOf } from "../../../apps/web/src/lib/artifacts/sleep-night";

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

export function sleepNightFixtures() {
  return {
    "sleep-night": {
      sleepNightOf: CASES.map((data) => ({ args: [data], result: sleepNightOf(data) })),
    },
  };
}
