#!/usr/bin/env node
/**
 * Teste de fumaca do pacote construido: o vitest resolve do fonte e esconde o que so quebra no `node` de verdade (o
 * repositorio e CommonJS). Carrega `@repo/voice` pelo mapa `exports`, roda uma fala com uma porta roteirizada e confere
 * a atualizacao `voice.parsed` contra o esquema do contrato, tambem pelo `dist`.
 */
const assert = require("node:assert/strict");

const voice = require("@repo/voice");
const { parseAgentRunUpdateData } = require("@repo/contracts/agent-runs");

assert.equal(voice.VOICE_PACKAGE, "@repo/voice");
for (const name of ["parseSpokenCommand", "toRunUpdate", "parseFoodDescription", "voiceCommandSchema"]) {
  assert.ok(voice[name], `${name} is exported`);
}

const raw = {
  type: "sleep", routineName: "", foodInputText: "", sleepHours: 6, sleepScore: null, workoutKind: "free",
  workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null, startTimeOfDay: "",
  startOffsetMinutes: null, durationMinutes: 360, endTimeOfDay: "", placeName: "",
};
const complete = async () => ({ value: raw, model: "smoke-model", provider: "smoke" });

(async () => {
  const command = await voice.parseSpokenCommand("vou dormir agora e volto em seis horas", {
    complete,
    now: new Date("2026-08-24T02:00:00.000Z"),
    timeZone: "America/Sao_Paulo",
  });
  assert.equal(command.input.kind, "sleep");
  assert.equal(command.schedule.estimatedFinishAt, "2026-08-24T08:00:00.000Z");
  const update = voice.toRunUpdate(command);
  assert.equal(parseAgentRunUpdateData(update.type, update.payload)?.success, true);
  console.log("voice dist smoke ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
