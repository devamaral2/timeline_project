import { expect, test } from "vitest";
import type { SleepData } from "@repo/contracts";
import { sleepNightOf } from "./sleep-night";

const legacy: SleepData = { trackedSleepTime: 450, score: 87 };

test("uma noite completa lista os estágios na ordem fixa, cada um com a parte no total dos estágios", () => {
  const night = sleepNightOf({ ...legacy, deepMinutes: 90, lightMinutes: 240, remMinutes: 100, awakeMinutes: 20 });

  expect(night.stages.map((stage) => stage.label)).toEqual(["Profundo", "Leve", "REM", "Acordado"]);
  expect(night.stages.map((stage) => stage.share)).toEqual([20, 53, 22, 4]);
  expect(night.stages.map((stage) => stage.duration)).toEqual(["1 h 30", "4 h", "1 h 40", "20 min"]);
});

test("só os estágios informados contam, e a parte é da soma deles", () => {
  const night = sleepNightOf({ ...legacy, lightMinutes: 60, remMinutes: 60 });

  expect(night.stages.map((stage) => [stage.label, stage.share])).toEqual([["Leve", 50], ["REM", 50]]);
});

test("um estágio com zero minutos entre outros continua na lista, com 0%", () => {
  const night = sleepNightOf({ ...legacy, deepMinutes: 60, awakeMinutes: 0 });

  expect(night.stages.map((stage) => [stage.label, stage.duration, stage.share])).toEqual([["Profundo", "1 h", 100], ["Acordado", "0 min", 0]]);
});

test("com todos os estágios informados em zero não há estágios", () => {
  expect(sleepNightOf({ ...legacy, remMinutes: 0 }).stages).toEqual([]);
  expect(sleepNightOf({ ...legacy, deepMinutes: 0, lightMinutes: 0, remMinutes: 0, awakeMinutes: 0 }).stages).toEqual([]);
});

test("a metade do percentual sobe, como o Math.round", () => {
  expect(sleepNightOf({ ...legacy, deepMinutes: 1, lightMinutes: 7 }).stages.map((stage) => stage.share)).toEqual([13, 88]);
});

test("os sinais seguem a ordem da noite e escrevem a unidade; zero e decimal são escritos como informados", () => {
  expect(sleepNightOf({ ...legacy, bedtime: "01:44", wakeTime: "09:11", restingHeartRateBpm: 52, awakenings: 3 }).signals).toEqual([
    { name: "Deitou", value: "01:44" },
    { name: "Acordou", value: "09:11" },
    { name: "FC de repouso", value: "52 bpm" },
    { name: "Despertares", value: "3" },
  ]);
  expect(sleepNightOf({ ...legacy, restingHeartRateBpm: 52.5, awakenings: 0 }).signals).toEqual([
    { name: "FC de repouso", value: "52.5 bpm" },
    { name: "Despertares", value: "0" },
  ]);
});

test("uma noite legada não tem estágios nem sinais", () => {
  expect(sleepNightOf(legacy)).toEqual({ stages: [], signals: [] });
});
