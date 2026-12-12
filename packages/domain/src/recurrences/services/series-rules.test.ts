import { describe, expect, test } from "vitest";
import { Recurrence } from "../entities/recurrence.entity";
import { type AgentNewSeries, buildRule, changesNothing, DEFAULT_TIME_OF_DAY, newSeriesOf, planSeriesEdit, RuleError } from "./series-rules";
import { reviseSeries } from "./revise-series";
import { buildOccurrence, resolveTemplate, sampleDayOf, storedTemplateOf } from "./recurrence-templates";

const SP = "America/Sao_Paulo";
const series = (over: Partial<AgentNewSeries> = {}): AgentNewSeries => ({
  name: "Corrida", kind: "training", frequency: "weekly", weekdays: ["mon"], timeOfDay: "07:00", ...over,
});

describe("regra da serie a partir do que o agente escreveu", () => {
  test("padroes do servidor: intervalo 1, dia da semana e do mes de inicio, 09:00", () => {
    // 2026-10-26 e segunda-feira.
    const weekly = buildRule({ frequency: "weekly", timeOfDay: DEFAULT_TIME_OF_DAY }, "2026-10-26", SP);
    expect(weekly).toMatchObject({ interval: 1, byWeekday: 1 << 1, timeOfDay: "09:00", startsOn: "2026-10-26" });
    const monthly = buildRule({ frequency: "monthly", timeOfDay: "09:00" }, "2026-10-26", SP);
    expect(monthly.byMonthDay).toBe(26);
  });

  test("dias uteis viram a mascara de segunda a sexta", () => {
    const rule = buildRule({ frequency: "weekly", weekdays: ["mon", "tue", "wed", "thu", "fri"], timeOfDay: "10:00" }, "2026-10-26", SP);
    expect(rule.byWeekday).toBe(0b011_1110);
  });

  test.each([
    ["dias da semana numa serie mensal", { frequency: "monthly" as const, weekdays: ["mon" as const], timeOfDay: "09:00" }],
    ["dia do mes numa serie diaria", { frequency: "daily" as const, monthDay: 5, timeOfDay: "09:00" }],
    ["mes numa serie mensal", { frequency: "monthly" as const, month: 3, timeOfDay: "09:00" }],
    ["termina antes de comecar", { frequency: "daily" as const, startsOn: "2026-11-01", endsOn: "2026-10-01", timeOfDay: "09:00" }],
  ])("recusa %s", (_, args) => {
    expect(() => buildRule(args, "2026-10-26", SP)).toThrow(RuleError);
  });

  test("o template leva o status e a prioridade so quando foram ditos; hora nao dita vira 09:00", () => {
    const { rule, template } = newSeriesOf(
      series({ name: "Pagar o aluguel", kind: "common", status: "todo", priority: "high", frequency: "monthly", weekdays: undefined, monthDay: 5, timeOfDay: undefined }),
      "2026-10-26", SP,
    );
    expect(rule).toMatchObject({ timeOfDay: "09:00", byMonthDay: 5 });
    expect(template).toMatchObject({ name: "Pagar o aluguel", status: "todo", priority: "high" });
    expect(newSeriesOf(series(), "2026-10-26", SP).template).toEqual({ kind: "training", name: "Corrida" });
  });
});

describe("o template resolvido", () => {
  test("vira o que a ocorrencia copia: padroes do dominio, sem artefatos, e a serie nunca cai em dia nenhum e recusada", () => {
    const { rule, template } = newSeriesOf(series({ location: " Parque " }), "2026-10-26", SP);
    expect(resolveTemplate("u1", template, rule)).toEqual({
      kind: "training", name: "Corrida", description: "", location: "Parque", tags: [], priority: "medium",
      notifyOffsetsMinutes: [5], artifactIds: [],
    });
    const never = buildRule({ frequency: "yearly", month: 2, monthDay: 30, timeOfDay: "09:00" }, "2026-10-26", SP);
    expect(() => sampleDayOf(never)).toThrow();
  });

  test("a ocorrencia copia o template e a janela da regra, e leva a procedencia so quando ela e dita", () => {
    const { rule, template } = newSeriesOf(series({ durationMinutes: 30 }), "2026-10-26", SP);
    const recurrence = Recurrence.create({ userId: "u1", rule, template: { ...resolveTemplate("u1", template, rule) } });
    const plain = buildOccurrence(recurrence, "2026-10-26");
    expect(plain).toMatchObject({ name: "Corrida", kind: "training", occurrence: { recurrenceId: recurrence.id, occurrenceOn: "2026-10-26" } });
    expect(plain.startedAt?.toISOString()).toBe("2026-10-26T10:00:00.000Z");
    expect(plain.estimatedFinishAt?.toISOString()).toBe("2026-10-26T10:30:00.000Z");
    expect(plain.createdByRunId).toBeUndefined();
    expect(buildOccurrence(recurrence, "2026-10-26", undefined, { createdByRunId: "run-1", idempotencyKey: "k" })).toMatchObject({
      createdByRunId: "run-1", idempotencyKey: "k",
    });
  });
});

describe("mudancas em series que ja existem", () => {
  const stored = (kind: string, name: string, extra: Record<string, unknown> = {}) => {
    const rule = buildRule({ frequency: "weekly", weekdays: ["mon"], timeOfDay: "07:00" }, "2026-10-26", SP);
    return Recurrence.create({
      userId: "u1", rule,
      template: { kind, name, description: "", tags: [], priority: "medium", notifyOffsetsMinutes: [], artifactIds: [], ...extra },
    });
  };

  test("trocar so a hora: a regra muda, o resto fica e o template nao e tocado", () => {
    const current = stored("training", "Corrida");
    const revision = planSeriesEdit(current, { id: current.id, timeOfDay: "08:00" }, SP);
    expect(revision.rule).toMatchObject({ timeOfDay: "08:00", frequency: "weekly", byWeekday: 1 << 1 });
    expect(revision.template).toBeUndefined();
  });

  test("trocar a frequencia descarta os dias da semana da anterior", () => {
    const current = stored("training", "Corrida");
    const revision = planSeriesEdit(current, { id: current.id, frequency: "daily" }, SP);
    expect(revision.rule).toMatchObject({ frequency: "daily", byWeekday: undefined });
    expect(revision.template).toBeUndefined();
  });

  test("renomear troca o template e mantem o status, o projeto e a tarefa de que a serie se segue", () => {
    const current = stored("meal", "Almoço", { status: "todo", artifactIds: ["a1"], parentTaskId: "e1", projectId: "p1" });
    const revision = planSeriesEdit(current, { id: current.id, name: "Almoço fixo", priority: "high" }, SP);
    expect(revision.template).toMatchObject({ kind: "meal", name: "Almoço fixo", status: "todo", priority: "high", parentTaskId: "e1", projectId: "p1" });
  });

  test("o local da serie: renomear o mantem, um lugar novo o troca e texto vazio o tira", () => {
    const current = stored("common", "Terapia", { location: "Consultório antigo" });
    const edit = (changes: object) => planSeriesEdit(current, { id: current.id, ...changes }, SP).template;
    expect(edit({ name: "Terapia semanal" })).toMatchObject({ name: "Terapia semanal", location: "Consultório antigo" });
    expect(edit({ location: "Clínica Saúde Emocional, Rua Um 10" })).toMatchObject({ name: "Terapia", location: "Clínica Saúde Emocional, Rua Um 10" });
    expect(edit({ location: "" })).not.toHaveProperty("location");
    expect(changesNothing({ id: current.id, location: "" })).toBe(false);
  });

  test("edicao sem campo novo e reconhecida", () => {
    expect(changesNothing({ id: "x" })).toBe(true);
    expect(changesNothing({ id: "x", interval: 2 })).toBe(false);
  });

  test("revisar vale de hoje em diante: a regra sobe a revisao, os artefatos da serie ficam e a marca d'agua recua para ontem", () => {
    const current = Recurrence.rehydrate({
      ...stored("common", "Corrida", { artifactIds: ["nota"] }), id: "rec-1", userId: "u1",
      rule: stored("common", "x").rule, template: { kind: "common", name: "Corrida", artifactIds: ["nota"] },
      revision: 3, materializedThrough: "2026-12-30", createdAt: new Date("2026-01-01"), updatedAt: new Date("2026-01-01"),
    });
    const now = new Date("2026-11-04T15:00:00.000Z");
    const revision = planSeriesEdit(current, { id: "rec-1", name: "Correr" }, SP);
    const { recurrence, fromDay } = reviseSeries(current, revision, now);
    expect(fromDay).toBe("2026-11-04");
    expect(recurrence.revision).toBe(4);
    expect(recurrence.materializedThrough).toBe("2026-11-03");
    expect(storedTemplateOf(recurrence)).toMatchObject({ name: "Correr", artifactIds: ["nota"] });
  });
});
