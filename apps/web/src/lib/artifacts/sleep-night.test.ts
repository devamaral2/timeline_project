import { describe, expect, test } from "vitest";
import type { SleepData, SleepPreviousNight } from "@repo/contracts";
import { sleepComparisonOf, sleepNightOf } from "./sleep-night";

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
    { key: "bedtime", name: "Deitou", value: "01:44" },
    { key: "wakeTime", name: "Acordou", value: "09:11" },
    { key: "restingHeartRate", name: "FC de repouso", value: "52 bpm" },
    { key: "awakenings", name: "Despertares", value: "3" },
  ]);
  expect(sleepNightOf({ ...legacy, restingHeartRateBpm: 52.5, awakenings: 0 }).signals).toEqual([
    { key: "restingHeartRate", name: "FC de repouso", value: "52.5 bpm" },
    { key: "awakenings", name: "Despertares", value: "0" },
  ]);
});

test("uma noite legada não tem estágios nem sinais", () => {
  expect(sleepNightOf(legacy)).toEqual({ stages: [], signals: [] });
});

describe("sleepComparisonOf: o título da noite", () => {
  const dated: SleepData = { ...legacy, date: "2026-12-02", bedtime: "01:44", wakeTime: "05:01" };

  test("junta o dia da semana, a data por extenso e a janela de sono", () => {
    expect(sleepComparisonOf(dated, null).title).toBe("Quarta, 2 de dezembro · 01:44 → 05:01");
    // O mesmo dia e mês do exemplo da spec, em 2025, caía numa terça.
    expect(sleepComparisonOf({ ...dated, date: "2025-12-02" }, null).title).toBe("Terça, 2 de dezembro · 01:44 → 05:01");
    expect(sleepComparisonOf({ ...dated, date: "2026-12-06" }, null).title).toBe("Domingo, 6 de dezembro · 01:44 → 05:01");
    expect(sleepComparisonOf({ ...dated, date: "2027-03-01" }, null).title).toBe("Segunda, 1 de março · 01:44 → 05:01");
  });

  test("só com as partes informadas", () => {
    expect(sleepComparisonOf({ ...legacy, date: "2026-12-02" }, null).title).toBe("Quarta, 2 de dezembro");
    expect(sleepComparisonOf({ ...legacy, bedtime: "01:44", wakeTime: "05:01" }, null).title).toBe("01:44 → 05:01");
    expect(sleepComparisonOf({ ...legacy, date: "2026-12-02", bedtime: "23:10" }, null).title).toBe("Quarta, 2 de dezembro · deitou 23:10");
    expect(sleepComparisonOf({ ...legacy, date: "2026-12-02", wakeTime: "07:05" }, null).title).toBe("Quarta, 2 de dezembro · acordou 07:05");
  });

  test("a noite antiga, sem data nem horários, não tem título", () => {
    expect(sleepComparisonOf(legacy, null).title).toBeNull();
  });
});

describe("sleepComparisonOf: o comparativo com a noite anterior", () => {
  const today: SleepData = {
    trackedSleepTime: 195, score: 41, date: "2026-12-02", bedtime: "01:44", wakeTime: "05:01",
    deepMinutes: 48, lightMinutes: 104, remMinutes: 43, awakeMinutes: 2, restingHeartRateBpm: 75, awakenings: 0,
  };
  const yesterday: SleepPreviousNight = {
    date: "2026-12-01",
    data: { trackedSleepTime: 199, score: 40, date: "2026-12-01", deepMinutes: 29, lightMinutes: 105, remMinutes: 41, awakeMinutes: 9, restingHeartRateBpm: 72, awakenings: 7 },
  };

  test("a noite do exemplo da spec: pílulas, valores de ontem e a frase", () => {
    expect(sleepComparisonOf(today, yesterday)).toEqual({
      title: "Quarta, 2 de dezembro · 01:44 → 05:01",
      stageDeltas: [
        { key: "deep", text: "↑ 29 → 48 min" },
        { key: "awake", text: "↓ 9 → 2 min" },
      ],
      previousLabel: "ontem",
      previousHeartRate: "ontem: 72 bpm",
      previousAwakenings: "ontem: 7",
      sentence: "Comparando com 01/12 (3h 19min, nota 40).",
    });
  });

  test("só os estágios que mudaram 5 min ou mais ganham pílula; 4 min não, 5 min sim", () => {
    const previous = (data: Partial<SleepData>): SleepPreviousNight => ({ date: "2026-12-01", data: { trackedSleepTime: 200, score: 40, ...data } });
    expect(sleepComparisonOf({ ...today, lightMinutes: 104 }, previous({ lightMinutes: 100 })).stageDeltas).toEqual([]);
    expect(sleepComparisonOf({ ...today, lightMinutes: 104 }, previous({ lightMinutes: 99 })).stageDeltas).toEqual([{ key: "light", text: "↑ 1 h 39 → 1 h 44" }]);
    expect(sleepComparisonOf({ ...today, remMinutes: 40 }, previous({ remMinutes: 45 })).stageDeltas).toEqual([{ key: "rem", text: "↓ 45 → 40 min" }]);
  });

  test("a pílula só existe quando os dois lados informam o estágio; zero é informado", () => {
    const previous = (data: Partial<SleepData>): SleepPreviousNight => ({ date: "2026-12-01", data: { trackedSleepTime: 200, score: 40, ...data } });
    expect(sleepComparisonOf({ ...today, deepMinutes: 48 }, previous({})).stageDeltas).toEqual([]);
    expect(sleepComparisonOf({ ...legacy, date: "2026-12-02" }, previous({ deepMinutes: 30 })).stageDeltas).toEqual([]);
    expect(sleepComparisonOf({ ...today, awakeMinutes: 0 }, previous({ awakeMinutes: 9 })).stageDeltas).toEqual([{ key: "awake", text: "↓ 9 → 0 min" }]);
  });

  test("a pílula escreve horas quando um dos lados chega a 60 min", () => {
    const previous: SleepPreviousNight = { date: "2026-12-01", data: { trackedSleepTime: 200, score: 40, lightMinutes: 240 } };
    expect(sleepComparisonOf({ ...today, lightMinutes: 150 }, previous).stageDeltas).toEqual([{ key: "light", text: "↓ 4 h → 2 h 30" }]);
    expect(sleepComparisonOf({ ...today, lightMinutes: 104 }, { ...previous, data: { ...previous.data, lightMinutes: 45 } }).stageDeltas).toEqual([{ key: "light", text: "↑ 45 min → 1 h 44" }]);
  });

  test("FC e despertares da anterior aparecem só quando a anterior os informa; zero é informado", () => {
    const sparse: SleepPreviousNight = { date: "2026-12-01", data: { trackedSleepTime: 200, score: 40, awakenings: 0 } };
    const result = sleepComparisonOf(today, sparse);
    expect(result.previousHeartRate).toBeNull();
    expect(result.previousAwakenings).toBe("ontem: 0");
  });

  test("a anterior que não é ontem usa a data no lugar de 'ontem'", () => {
    const old: SleepPreviousNight = { date: "2026-11-28", data: { trackedSleepTime: 360, score: 70, restingHeartRateBpm: 72, awakenings: 2 } };
    const result = sleepComparisonOf(today, old);
    expect(result.previousLabel).toBe("em 28/11");
    expect(result.previousHeartRate).toBe("em 28/11: 72 bpm");
    expect(result.previousAwakenings).toBe("em 28/11: 2");
    expect(result.sentence).toBe("Comparando com 28/11 (6h, nota 70).");
  });

  test("'ontem' vale na virada do mês e do ano", () => {
    const previous: SleepPreviousNight = { date: "2026-12-31", data: { trackedSleepTime: 200, score: 40, awakenings: 1 } };
    expect(sleepComparisonOf({ ...today, date: "2027-01-01" }, previous).previousLabel).toBe("ontem");
  });

  test("a duração da frase: horas e minutos, só minutos, só horas; a nota decimal fica como veio", () => {
    const sentence = (trackedSleepTime: number, score = 40) => sleepComparisonOf(today, { date: "2026-12-01", data: { trackedSleepTime, score } }).sentence;
    expect(sentence(45)).toBe("Comparando com 01/12 (45min, nota 40).");
    expect(sentence(420)).toBe("Comparando com 01/12 (7h, nota 40).");
    expect(sentence(437, 82.5)).toBe("Comparando com 01/12 (7h 17min, nota 82,5).");
  });

  test("sem noite anterior, ou sem data de um dos lados, não há comparativo, só o título", () => {
    const none = { stageDeltas: [], previousLabel: null, previousHeartRate: null, previousAwakenings: null, sentence: null };
    expect(sleepComparisonOf(today, null)).toEqual({ title: "Quarta, 2 de dezembro · 01:44 → 05:01", ...none });
    expect(sleepComparisonOf(today, undefined)).toMatchObject(none);
    const { date: _date, ...undated } = today;
    expect(sleepComparisonOf(undated, yesterday)).toEqual({ title: "01:44 → 05:01", ...none });
  });
});
