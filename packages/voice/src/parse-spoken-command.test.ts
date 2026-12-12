import { expect, test, vi } from "vitest";
import { z } from "zod";
import { parseSpokenCommand, type SpokenCommandOptions } from "./parse-spoken-command";
import { voiceCommandSchema } from "./command";
import { scriptedCompletion } from "./testing/scripted-completion";

// 23:00 do dia 23/08 no horario de Sao Paulo (UTC-3).
const lateNight = new Date("2026-08-24T02:00:00.000Z");
const TIME_ZONE = "America/Sao_Paulo";

function aRawCommand(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
    placeName: "",
    ...overrides,
  };
}

async function parse(raw: Record<string, unknown>, transcript: string, options: Partial<SpokenCommandOptions> = {}) {
  const { complete, calls } = scriptedCompletion([raw]);
  const command = await parseSpokenCommand(transcript, { complete, now: lateNight, timeZone: TIME_ZONE, ...options });
  return { command, calls };
}

test("asks the model for the strict task_command shape and returns the parsed command", async () => {
  const { command, calls } = await parse(aRawCommand({ routineName: "Estudar ingles" }), "comecei a estudar ingles", {
    clock: () => 5,
  });

  expect(command).toEqual({
    action: "create_task",
    input: { name: "Estudar ingles", kind: "common", tags: [] },
    spokenWindow: {},
    schedule: { startedAt: lateNight.toISOString() },
    modelProvider: "provedor-de-teste",
    modelName: "modelo-de-teste",
    latencyMs: 0,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.toolName).toBe("task_command");
  expect(calls[0]?.prompt).toContain("comecei a estudar ingles");
  // O schema que vai ao modelo exige toda chave e nenhuma a mais, como o schema estrito de antes.
  const sent = z.toJSONSchema(calls[0]?.schema as unknown as z.ZodType, { io: "input" }) as {
    required: string[];
    additionalProperties: boolean;
  };
  expect(sent.required).toEqual(Object.keys(aRawCommand()));
  expect(sent.additionalProperties).toBe(false);
});

test("measures the latency of the model call with the injected clock", async () => {
  const clock = vi.fn().mockReturnValueOnce(1_000).mockReturnValueOnce(1_380);
  const { command } = await parse(aRawCommand(), "oi", { clock });

  expect(command.latencyMs).toBe(380);
});

test("falls back to the transcript when the model leaves the routine name empty", async () => {
  const { command } = await parse(aRawCommand({ routineName: "  " }), "  fui correr no parque  ");

  expect(command.input).toEqual({ name: "fui correr no parque", kind: "common", tags: [] });
});

test("cuts the fallback routine name at 60 characters", async () => {
  const { command } = await parse(aRawCommand(), "a".repeat(100));

  expect(command.input.name).toBe("a".repeat(60));
});

test("falls back to routine when the model returns an unknown type", async () => {
  const { command } = await parse(aRawCommand({ type: "meditation" }), "meditei 10 minutos");

  expect(command.input).toEqual({ name: "meditei 10 minutos", kind: "common", tags: [] });
});

test("reads sleep values above 24 as minutes", async () => {
  const { command } = await parse(aRawCommand({ type: "sleep", sleepHours: 450, sleepScore: 80 }), "dormi");

  expect(command.input).toEqual({
    kind: "sleep",
    artifacts: [{ type: "sleep", data: { trackedSleepTime: 450, score: 80 } }],
    tags: [],
  });
});

test("converts decimal sleep hours to minutes", async () => {
  const { command } = await parse(aRawCommand({ type: "sleep", sleepHours: 7.5, sleepScore: 80 }), "dormi sete e meia");

  expect(command.input.artifacts).toEqual([{ type: "sleep", data: { trackedSleepTime: 450, score: 80 } }]);
});

test("clamps the sleep score and drops a missing duration", async () => {
  const { command } = await parse(aRawCommand({ type: "sleep", sleepHours: null, sleepScore: 320 }), "dormi mal");

  expect(command.input.artifacts).toEqual([{ type: "sleep", data: { score: 100 } }]);
});

test("builds a weightlifting workout with empty sets", async () => {
  const { command } = await parse(
    aRawCommand({ type: "training", workoutKind: "weightlifting", workoutDurationMinutes: 50, workoutCalories: 300 }),
    "treinei peito",
  );

  expect(command.input).toEqual({
    kind: "training",
    artifacts: [
      { type: "training", data: { workouts: [{ workoutCode: "weightlifting", calories: 300, duration: 50, sets: [] }] } },
    ],
    tags: [],
  });
});

test("builds a running workout with the reported distance", async () => {
  const { command } = await parse(
    aRawCommand({ type: "training", workoutKind: "running", workoutDurationMinutes: 30, workoutDistanceKm: 5 }),
    "corri cinco quilometros em trinta minutos",
  );

  expect(command.input.artifacts).toEqual([
    {
      type: "training",
      data: { workouts: [{ workoutCode: "running", calories: 0, duration: 30, distance: 5, pace: 0 }] },
    },
  ]);
});

test("builds a walking workout with distance and pace", async () => {
  const { command } = await parse(
    aRawCommand({ type: "training", workoutKind: "walking", workoutDurationMinutes: 120, workoutDistanceKm: 24 }),
    "caminhei vinte e quatro quilometros",
  );

  expect(command.input.artifacts).toEqual([
    {
      type: "training",
      data: { workouts: [{ workoutCode: "walking", calories: 0, duration: 120, distance: 24, pace: 0 }] },
    },
  ]);
});

test("builds a free workout when the kind is not one of the cardio ones", async () => {
  const { command } = await parse(
    aRawCommand({ type: "training", workoutKind: "free", workoutDurationMinutes: 40 }),
    "fiz yoga por quarenta minutos",
  );

  expect(command.input.artifacts).toEqual([
    { type: "training", data: { workouts: [{ workoutCode: "free", calories: 0, duration: 40 }] } },
  ]);
});

test("keeps the workout list empty when the phrase carried no numbers", async () => {
  const { command } = await parse(aRawCommand({ type: "training" }), "fui pra academia");

  expect(command.input).toEqual({ kind: "training", artifacts: [{ type: "training", data: { workouts: [] } }], tags: [] });
});

test("uses the transcript as the food text when the model returns none", async () => {
  const { command } = await parse(aRawCommand({ type: "food", foodInputText: "" }), "comi uma banana");

  expect(command.input).toEqual({
    kind: "meal",
    artifacts: [{ type: "food", data: { inputText: "comi uma banana" } }],
    tags: [],
  });
});

test("keeps only the consumed part of the phrase as the food text", async () => {
  const { command } = await parse(
    aRawCommand({ type: "food", foodInputText: " arroz, feijao e frango " }),
    "almocei arroz, feijao e frango",
  );

  expect(command.input.artifacts).toEqual([{ type: "food", data: { inputText: "arroz, feijao e frango" } }]);
});

test("carries the spoken window through, resolved against now in the time zone", async () => {
  const { command } = await parse(
    aRawCommand({ type: "sleep", sleepHours: 6, durationMinutes: 360, endTimeOfDay: "06:00" }),
    "vou dormir agora e volto em seis horas",
  );

  expect(command.spokenWindow).toEqual({ durationMinutes: 360, endTimeOfDay: "06:00" });
  expect(command.schedule).toEqual({
    startedAt: "2026-08-24T02:00:00.000Z",
    // A duracao vence a hora do relogio: seis horas depois das 23:00 locais.
    estimatedFinishAt: "2026-08-24T08:00:00.000Z",
  });
});

test("treats empty clock strings as no window at all", async () => {
  const { command } = await parse(aRawCommand({ startTimeOfDay: "  ", endTimeOfDay: "" }), "oi");

  expect(command.spokenWindow).toEqual({});
  expect(command.schedule).toEqual({ startedAt: lateNight.toISOString() });
});

test("passes the place the phrase named, trimmed, and omits it when generic", async () => {
  const named = await parse(aRawCommand({ placeName: " clinica saude emocional " }), "quero ir a clinica saude emocional");
  const generic = await parse(aRawCommand({ placeName: "  " }), "fui na padaria");

  expect(named.command.place).toBe("clinica saude emocional");
  expect(generic.command).not.toHaveProperty("place");
});

test("returns a command that its own schema accepts, also after a JSON round trip", async () => {
  const { command } = await parse(
    aRawCommand({ type: "training", workoutKind: "running", workoutDurationMinutes: 30, workoutDistanceKm: 5, placeName: "parque" }),
    "corri",
  );

  expect(voiceCommandSchema.safeParse(command).success).toBe(true);
  expect(voiceCommandSchema.parse(JSON.parse(JSON.stringify(command)))).toEqual(JSON.parse(JSON.stringify(command)));
});

test("lets a failing model call reach the caller", async () => {
  const { complete } = scriptedCompletion([new Error("provider down")]);

  await expect(parseSpokenCommand("oi", { complete, now: lateNight, timeZone: TIME_ZONE })).rejects.toThrow("provider down");
});

test("does not log: the package holds no key and writes nothing", async () => {
  const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
  await parse(aRawCommand(), "oi");

  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});
