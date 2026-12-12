import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { expect, test } from "vitest";
import { voiceCommandSchema, type VoiceCommand } from "./command";
import { parseSpokenCommand } from "./parse-spoken-command";
import { toRunUpdate } from "./run-update";
import { scriptedCompletion } from "./testing/scripted-completion";

const raw = {
  type: "training",
  routineName: "",
  foodInputText: "",
  sleepHours: null,
  sleepScore: null,
  workoutKind: "running",
  workoutDurationMinutes: 30,
  workoutCalories: null,
  workoutDistanceKm: 5,
  startTimeOfDay: "",
  startOffsetMinutes: -20,
  durationMinutes: 30,
  endTimeOfDay: "",
  placeName: "parque da cidade",
};

async function aCommand(): Promise<VoiceCommand> {
  const { complete } = scriptedCompletion([raw], { name: "x-ai/grok-4.5", provider: "openrouter" });
  let tick = 0;
  return parseSpokenCommand("corri cinco quilometros", {
    complete,
    now: new Date("2026-08-24T02:00:00.000Z"),
    timeZone: "America/Sao_Paulo",
    clock: () => (tick += 380),
  });
}

test("builds the voice.parsed update the S02 schema accepts", async () => {
  const update = toRunUpdate(await aCommand());

  expect(update.type).toBe("voice.parsed");
  const checked = parseAgentRunUpdateData(update.type, update.payload);
  expect(checked?.success).toBe(true);
  expect(update.payload.latencyMs).toBe(380);
  expect(update.payload.model).toBe("x-ai/grok-4.5");
});

test("the recorded command is the parsed command, minus what the update keeps beside it", async () => {
  const command = await aCommand();
  const { command: recorded } = toRunUpdate(command).payload;

  expect(recorded).not.toHaveProperty("latencyMs");
  expect(recorded).not.toHaveProperty("modelName");
  expect(recorded).toMatchObject({ action: "create_task", place: "parque da cidade", input: { kind: "training" } });
});

test("the payload survives JSON and the command parses back into a voice command", async () => {
  const command = await aCommand();
  const stored = JSON.parse(JSON.stringify(toRunUpdate(command).payload)) as { command: unknown; latencyMs: number; model: string };

  const back = voiceCommandSchema.parse({ ...(stored.command as object), modelName: stored.model, latencyMs: stored.latencyMs });
  expect(back).toEqual(command);
});

test("writes nothing: it only returns the entry", async () => {
  const command = await aCommand();

  expect(toRunUpdate(command)).toEqual(toRunUpdate(command));
});
