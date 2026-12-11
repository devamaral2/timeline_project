import { expect, test } from "vitest";
import type { StructuredCompletionInput } from "../../agent/gateways/structured-completion.gateway";
import {
  StructuredTaskCommandParsingGateway,
  toCreateTaskInput,
  toTaskSchedule,
  type RawTaskCommand,
} from "./structured-task-command-parsing.gateway";

function aRawCommand(overrides: Partial<RawTaskCommand> = {}): Partial<RawTaskCommand> {
  return {
    type: "common",
    routineName: "",
    foodInputText: "",
    sleepHours: null,
    sleepScore: null,
    workoutKind: "free",
    workoutDurationMinutes: null,
    workoutCalories: null,
    workoutDistanceKm: null,
    startTimeOfDay: "",
    startOffsetMinutes: null,
    durationMinutes: null,
    endTimeOfDay: "",
    ...overrides,
  };
}

test("pede o schema task_command pela chamada estruturada e devolve o comando lido", async () => {
  const calls: StructuredCompletionInput[] = [];
  const structured = {
    async complete(input: StructuredCompletionInput) {
      calls.push(input);
      return { value: aRawCommand({ type: "common", routineName: "Estudar ingles" }), modelName: "x-ai/grok-4.5" };
    },
  };
  const gateway = new StructuredTaskCommandParsingGateway(structured, { build: () => "command prompt" });

  const result = await gateway.parseCommand({ text: "comecei a estudar ingles" });

  expect(result).toEqual({
    input: { name: "Estudar ingles", kind: "common", tags: [] },
    schedule: {
      startTimeOfDay: undefined,
      startOffsetMinutes: undefined,
      durationMinutes: undefined,
      endTimeOfDay: undefined,
    },
    modelProvider: "openrouter",
    modelName: "x-ai/grok-4.5",
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ user: "command prompt", schemaName: "task_command" });
  expect(calls[0]?.schema).toMatchObject({ type: "object", required: expect.arrayContaining(["type", "routineName", "placeName"]) });
});

test("o lugar que a frase citou segue como foi dito, e um lugar em branco some", async () => {
  const reply = (placeName: string) => new StructuredTaskCommandParsingGateway({
    complete: async () => ({ value: aRawCommand({ placeName }), modelName: "m" }),
  });

  expect(await reply("  Academia Smart ").parseCommand({ text: "fui" })).toMatchObject({ place: "Academia Smart" });
  expect(await reply("   ").parseCommand({ text: "fui" })).not.toHaveProperty("place");
});

test("a falha da chamada estruturada sobe para a fila decidir", async () => {
  const gateway = new StructuredTaskCommandParsingGateway({ complete: async () => { throw new Error("fora do ar"); } });

  await expect(gateway.parseCommand({ text: "oi" })).rejects.toThrow("fora do ar");
});

test("falls back to the transcript when the model leaves the routine name empty", () => {
  const input = toCreateTaskInput(aRawCommand({ type: "common", routineName: "  " }), "  fui correr no parque  ");

  expect(input).toEqual({ name: "fui correr no parque", kind: "common", tags: [] });
});

test("falls back to routine when the model returns an unknown type", () => {
  const input = toCreateTaskInput(aRawCommand({ type: "meditation" }), "meditei 10 minutos");

  expect(input).toEqual({ name: "meditei 10 minutos", kind: "common", tags: [] });
});

test("reads sleep values above 24 as minutes", () => {
  const input = toCreateTaskInput(
    aRawCommand({ type: "sleep", sleepHours: 450, sleepScore: 80 }),
    "dormi",
  );

  expect(input).toEqual({
    kind: "sleep",
    artifacts: [{ type: "sleep", data: { trackedSleepTime: 450, score: 80 } }],
    tags: [],
  });
});

test("clamps the sleep score and drops a missing duration", () => {
  const input = toCreateTaskInput(
    aRawCommand({ type: "sleep", sleepHours: null, sleepScore: 320 }),
    "dormi mal",
  );

  expect(input).toEqual({
    kind: "sleep",
    artifacts: [{ type: "sleep", data: { trackedSleepTime: undefined, score: 100 } }],
    tags: [],
  });
});

test("builds a weightlifting workout with empty sets", () => {
  const input = toCreateTaskInput(
    aRawCommand({
      type: "training",
      workoutKind: "weightlifting",
      workoutDurationMinutes: 50,
      workoutCalories: 300,
    }),
    "treinei peito",
  );

  expect(input).toEqual({
    kind: "training",
    artifacts: [{ type: "training", data: { workouts: [{ workoutCode: "weightlifting", calories: 300, duration: 50, sets: [] }] } }],
    tags: [],
  });
});

test("builds a running workout with the reported distance", () => {
  const input = toCreateTaskInput(
    aRawCommand({
      type: "training",
      workoutKind: "running",
      workoutDurationMinutes: 30,
      workoutDistanceKm: 5,
    }),
    "corri cinco quilometros em trinta minutos",
  );

  expect(input).toEqual({
    kind: "training",
    artifacts: [
      {
        type: "training",
        data: { workouts: [{ workoutCode: "running", calories: 0, duration: 30, distance: 5, pace: 0 }] },
      },
    ],
    tags: [],
  });
});

test("builds a walking workout with distance and pace", () => {
  const input = toCreateTaskInput(
    aRawCommand({
      type: "training",
      workoutKind: "walking",
      workoutDurationMinutes: 120,
      workoutDistanceKm: 24,
    }),
    "caminhei vinte e quatro quilometros",
  );

  expect(input).toEqual({
    kind: "training",
    artifacts: [
      {
        type: "training",
        data: {
          workouts: [
            { workoutCode: "walking", calories: 0, duration: 120, distance: 24, pace: 0 },
          ],
        },
      },
    ],
    tags: [],
  });
});

test("keeps the workout list empty when the phrase carried no numbers", () => {
  const input = toCreateTaskInput(aRawCommand({ type: "training" }), "fui pra academia");

  expect(input).toEqual({ kind: "training", artifacts: [{ type: "training", data: { workouts: [] } }], tags: [] });
});

test("carries the spoken window through to the schedule", () => {
  const schedule = toTaskSchedule(
    aRawCommand({ type: "sleep", durationMinutes: 360, endTimeOfDay: "06:00" }),
  );

  expect(schedule).toEqual({
    startTimeOfDay: undefined,
    startOffsetMinutes: undefined,
    durationMinutes: 360,
    endTimeOfDay: "06:00",
  });
});

test("treats empty clock strings as no window at all", () => {
  const schedule = toTaskSchedule(aRawCommand({ startTimeOfDay: "  ", endTimeOfDay: "" }));

  expect(schedule).toEqual({
    startTimeOfDay: undefined,
    startOffsetMinutes: undefined,
    durationMinutes: undefined,
    endTimeOfDay: undefined,
  });
});

test("uses the transcript when the model returns no food text", () => {
  const input = toCreateTaskInput(
    aRawCommand({ type: "food", foodInputText: "" }),
    "comi uma banana",
  );

  expect(input).toEqual({ kind: "meal", artifacts: [{ type: "food", data: { inputText: "comi uma banana" } }], tags: [] });
});
