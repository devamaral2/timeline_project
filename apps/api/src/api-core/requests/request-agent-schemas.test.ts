import { describe, expect, test } from "vitest";
import { entityOutput, sleepEditOutput, spokenSleepNight } from "./request-agent-schemas";
import { z } from "zod";

const edit = (over: Record<string, unknown> = {}) => ({ id: "a1", name: null, tags: null, ...over });
const sleepTask = (over: Record<string, unknown> = {}) => ({
  name: "Dormir", kind: "sleep", status: null, priority: null, longRunning: false, startedAt: null, estimatedFinishAt: null,
  description: null, tags: [], ...over,
});

describe("sleepEditOutput", () => {
  test("aceita a noite inteira: data, horarios, estagios, FC e despertares", () => {
    const night = {
      date: "2026-12-02", trackedSleepTime: 195, score: 41, bedtime: "01:44", wakeTime: "05:01", deepMinutes: 48,
      lightMinutes: 104, remMinutes: 43, awakeMinutes: 2, restingHeartRateBpm: 75, awakenings: 0,
    };
    expect(sleepEditOutput.parse({ edits: [edit(night)] }).edits[0]).toMatchObject(night);
  });

  test("campo que o agente nao devolve e null (nao muda); zero continua zero", () => {
    const [parsed] = sleepEditOutput.parse({ edits: [edit({ awakenings: 0, deepMinutes: 0 })] }).edits;
    expect(parsed).toMatchObject({ awakenings: 0, deepMinutes: 0, date: null, bedtime: null, restingHeartRateBpm: null });
    expect(spokenSleepNight(parsed ?? {})).toEqual({ awakenings: 0, deepMinutes: 0 });
  });

  test.each([
    ["data fora do formato", { date: "02/12/2026" }],
    ["data que nao existe no calendario", { date: "2026-02-30" }],
    ["horario fora de HH:MM", { wakeTime: "5h10" }],
    ["hora 24", { bedtime: "24:00" }],
    ["minutos negativos", { remMinutes: -1 }],
    ["FC zero", { restingHeartRateBpm: 0 }],
    ["despertares fracionados", { awakenings: 1.5 }],
    ["nota acima de 100", { score: 101 }],
  ])("recusa %s", (_label, over) => {
    expect(sleepEditOutput.safeParse({ edits: [edit(over)] }).success).toBe(false);
  });

  test("o formato que o modelo recebe exige todos os campos da noite (anulaveis)", () => {
    const json = z.toJSONSchema(sleepEditOutput) as unknown as { properties: { edits: { items: { required: string[] } } } };
    expect(json.properties.edits.items.required).toEqual(expect.arrayContaining(["date", "bedtime", "awakenings", "restingHeartRateBpm"]));
  });
});

describe("entityOutput: tarefa de sono", () => {
  test("sem noite dita, `sleep` e null", () => {
    expect(entityOutput.parse({ tasks: [sleepTask()] }).tasks[0]?.sleep).toBeNull();
  });

  test("com a noite dita, so o que veio entra e o resto e null; zero e valor", () => {
    const [parsed] = entityOutput.parse({ tasks: [sleepTask({ sleep: { score: 41, deepMinutes: 48, awakenings: 0 } })] }).tasks;
    expect(parsed?.sleep).toMatchObject({ score: 41, deepMinutes: 48, awakenings: 0, date: null, restingHeartRateBpm: null });
    expect(spokenSleepNight(parsed?.sleep ?? {})).toEqual({ score: 41, deepMinutes: 48, awakenings: 0 });
  });

  test("recusa horario e data fora do formato", () => {
    expect(entityOutput.safeParse({ tasks: [sleepTask({ sleep: { bedtime: "1h44" } })] }).success).toBe(false);
    expect(entityOutput.safeParse({ tasks: [sleepTask({ sleep: { date: "ontem" } })] }).success).toBe(false);
    expect(entityOutput.safeParse({ tasks: [sleepTask({ sleep: { date: "2026-02-30" } })] }).success).toBe(false);
  });
});
