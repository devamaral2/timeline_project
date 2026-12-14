import type { TaskCardDto } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import { projectFixture } from "@/test/project-fixture";
import { TASK_TABS, tabOf, tabsOf } from "./task-tabs";

function card(id: string, overrides: Partial<TaskCardDto> = {}): TaskCardDto {
  return {
    id,
    actor: "human",
    kind: "common",
    status: "todo",
    priority: "medium",
    name: id,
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

describe("task-tabs", () => {
  it("são cinco abas, na ordem da tela", () => {
    expect(TASK_TABS.map((tab) => tab.name)).toEqual(["Em aberto", "Reservadas", "Feitas", "Canceladas", "Sem status"]);
  });

  it("cada status mora na sua aba", () => {
    expect(tabOf({ status: "todo" })).toBe("open");
    expect(tabOf({ status: "reserved" })).toBe("reserved");
    expect(tabOf({ status: "done" })).toBe("done");
    expect(tabOf({ status: "cancel" })).toBe("cancel");
    expect(tabOf({ status: undefined })).toBe("reference");
  });

  it("Em aberto vai por data, as sem data no fim na ordem recebida; a longa conta pelo prazo", () => {
    const tabs = tabsOf([
      card("sem-a"),
      card("tarde", { startedAt: "2026-09-15T15:00:00-03:00" }),
      card("longa", { longRunning: true, estimatedFinishAt: "2026-09-14T20:00:00-03:00" }),
      card("sem-b"),
      card("cedo", { startedAt: "2026-09-14T08:00:00-03:00" }),
    ]);
    expect(tabs.open.map((entry) => entry.id)).toEqual(["cedo", "longa", "tarde", "sem-a", "sem-b"]);
  });

  it("Reservadas, Feitas e Canceladas vão pela última alteração, a mais recente em cima", () => {
    const tabs = tabsOf([
      card("r-velha", { status: "reserved", updatedAt: "2026-09-01T10:00:00.000Z" }),
      card("r-nova", { status: "reserved", updatedAt: "2026-09-10T10:00:00.000Z" }),
      card("f-velha", { status: "done", updatedAt: "2026-09-02T10:00:00.000Z" }),
      card("f-nova", { status: "done", updatedAt: "2026-09-12T10:00:00.000Z" }),
      card("c-velha", { status: "cancel", updatedAt: "2026-09-03T10:00:00.000Z" }),
      card("c-nova", { status: "cancel", updatedAt: "2026-09-13T10:00:00.000Z" }),
    ]);
    expect(tabs.reserved.map((entry) => entry.id)).toEqual(["r-nova", "r-velha"]);
    expect(tabs.done.map((entry) => entry.id)).toEqual(["f-nova", "f-velha"]);
    expect(tabs.cancel.map((entry) => entry.id)).toEqual(["c-nova", "c-velha"]);
  });

  it("Sem status vai por data de início", () => {
    const tabs = tabsOf([
      card("depois", { status: undefined, startedAt: "2026-09-16T10:00:00-03:00" }),
      card("antes", { status: undefined, startedAt: "2026-09-15T10:00:00-03:00" }),
    ]);
    expect(tabs.reference.map((entry) => entry.id)).toEqual(["antes", "depois"]);
  });
});
