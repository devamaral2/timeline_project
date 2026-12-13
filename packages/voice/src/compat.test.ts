import type { CreateTaskInput } from "@repo/contracts";
import { createTaskInputSchema } from "@repo/contracts/schemas";
import { expect, test } from "vitest";
import type { RawSpokenCommand, VoiceCommand } from "./command";
import { parseSpokenCommand } from "./parse-spoken-command";
import { scriptedCompletion } from "./testing/scripted-completion";

const empty: RawSpokenCommand = {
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
};

const cases: [string, Partial<RawSpokenCommand>][] = [
  ["common", { routineName: "Estudar ingles" }],
  ["food", { type: "food", foodInputText: "banana" }],
  ["sleep", { type: "sleep", sleepHours: 7.5, sleepScore: 80 }],
  ["sleep without numbers", { type: "sleep" }],
  ["training with numbers", { type: "training", workoutKind: "running", workoutDurationMinutes: 30, workoutDistanceKm: 5 }],
  ["training without numbers", { type: "training" }],
];

/** Tipo: o `input` da fala continua atribuivel ao `CreateTaskInput` que o caso de uso de criar tarefa recebe. */
function asCreateTaskInput(command: VoiceCommand): CreateTaskInput {
  return { ...command.input, startedAt: command.schedule.startedAt, estimatedFinishAt: command.schedule.estimatedFinishAt };
}

test.each(cases)("the %s command is accepted by the API's createTaskInputSchema", async (_name, raw) => {
  const { complete } = scriptedCompletion([{ ...empty, ...raw }]);
  const command = await parseSpokenCommand("frase", {
    complete,
    now: new Date("2026-08-24T02:00:00.000Z"),
    timeZone: "America/Sao_Paulo",
  });

  const result = createTaskInputSchema.safeParse(asCreateTaskInput(command));
  expect(result.error?.issues).toBeUndefined();
});
