import type { TaskCardDto } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import { projectFixture } from "@/test/project-fixture";
import { afterStatusChange, taskSwipe, withStatus } from "./task-swipe";

const NOW = new Date("2026-09-14T13:00:00.000Z");

function card(overrides: Partial<TaskCardDto> = {}): TaskCardDto {
  return {
    id: "t-1",
    actor: "human",
    kind: "common",
    status: "todo",
    priority: "medium",
    name: "Tarefa",
    description: "",
    project: projectFixture("project-1", "diario", true),
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...overrides,
  };
}

const statusOf = (action: { status: string } | null) => action?.status ?? null;

describe("taskSwipe", () => {
  it("Em aberto e Sem status: direita Feito na primeira parada e Cancelar na segunda, esquerda Reservar", () => {
    for (const status of ["todo", undefined] as const) {
      const swipe = taskSwipe({ status }, "list");
      expect(statusOf(swipe.toRight)).toBe("done");
      expect(statusOf(swipe.toLeft)).toBe("reserved");
      expect(statusOf(swipe.toRightSecond)).toBe("cancel");
    }
  });

  it("Reservada: direita Feito e, na segunda parada, Cancelar; esquerda volta a Em aberto", () => {
    const swipe = taskSwipe({ status: "reserved" }, "list");
    expect(statusOf(swipe.toRight)).toBe("done");
    expect(statusOf(swipe.toLeft)).toBe("todo");
    expect(statusOf(swipe.toRightSecond)).toBe("cancel");
  });

  it("Feita e Cancelada: só a direita, que reabre; não há esquerda nem segunda parada", () => {
    for (const status of ["done", "cancel"] as const) {
      const swipe = taskSwipe({ status }, "list");
      expect(statusOf(swipe.toRight)).toBe("todo");
      expect(swipe.toLeft).toBeNull();
      expect(swipe.toRightSecond).toBeNull();
    }
  });

  it("na lista nenhuma ação volta ao lugar; na agenda Feito e Em aberto voltam, Reservar e Cancelar saem", () => {
    expect(taskSwipe({ status: "todo" }, "list").toRight?.returns).toBeUndefined();
    const agenda = taskSwipe({ status: "todo" }, "agenda");
    expect(agenda.toRight?.returns).toBe(true);
    expect(agenda.toLeft?.returns).toBeUndefined();
    expect(agenda.toRightSecond?.returns).toBeUndefined();
    expect(taskSwipe({ status: "done" }, "agenda").toRight?.returns).toBe(true);
  });
});

describe("afterStatusChange", () => {
  it("troca o status e a última alteração, sem mexer no cartão original", () => {
    const original = card({ startedAt: "2026-09-15T09:00:00-03:00" });
    const next = afterStatusChange(original, "done", NOW);
    expect(next).toMatchObject({ status: "done", updatedAt: "2026-09-14T13:00:00.000Z", startedAt: "2026-09-15T09:00:00-03:00" });
    expect(original.status).toBe("todo");
  });

  it("reservar apaga as datas; Sem status apaga o status", () => {
    const reserved = afterStatusChange(card({ startedAt: "2026-09-15T09:00:00-03:00", estimatedFinishAt: "2026-09-15T10:00:00-03:00" }), "reserved", NOW);
    expect(reserved.status).toBe("reserved");
    expect(reserved).not.toHaveProperty("startedAt");
    expect(reserved).not.toHaveProperty("estimatedFinishAt");
    expect(afterStatusChange(card(), null, NOW)).not.toHaveProperty("status");
  });
});

describe("withStatus", () => {
  it("troca so o status: na reservada as datas ficam, para a linha da agenda nao sair do dia no meio do gesto", () => {
    const original = card({ startedAt: "2026-09-15T09:00:00-03:00", estimatedFinishAt: "2026-09-15T10:00:00-03:00" });
    const reserved = withStatus(original, "reserved", NOW);
    expect(reserved).toMatchObject({ status: "reserved", startedAt: "2026-09-15T09:00:00-03:00", estimatedFinishAt: "2026-09-15T10:00:00-03:00" });
    expect(withStatus(original, null, NOW)).not.toHaveProperty("status");
    expect(original.status).toBe("todo");
  });
});
