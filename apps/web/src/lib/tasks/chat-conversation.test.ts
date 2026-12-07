import { describe, expect, it } from "vitest";
import { projectFixture } from "@/test/project-fixture";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { chatConversationOf, momentOfDay } from "./chat-conversation";

function turn(overrides: Partial<RequestTurnDto> & { id: string }): RequestTurnDto {
  return {
    route: "steps",
    status: "completed",
    text: "mensagem",
    createdAt: "2026-11-28T07:42:00-03:00",
    finishedAt: "2026-11-28T07:43:00-03:00",
    steps: [],
    entities: [],
    ...overrides,
  };
}

function conversation(overrides: Partial<RequestDto>): RequestDto {
  return {
    id: "chat-1",
    kind: "chat",
    route: "steps",
    status: "completed",
    title: "Treinos",
    project: projectFixture("p", "diario", true),
    createdAt: "2026-11-28T07:42:00-03:00",
    updatedAt: "2026-11-28T08:04:00-03:00",
    steps: [],
    entities: [],
    ...overrides,
  };
}

describe("chatConversationOf", () => {
  it("conta os turnos e traz o primeiro pedido e a hora do fim do ultimo", () => {
    const view = chatConversationOf(
      conversation({
        turns: [
          turn({ id: "t1", text: "Monte meus treinos" }),
          turn({ id: "t2", text: "Troque a quinta", createdAt: "2026-11-28T08:00:00-03:00", finishedAt: "2026-11-28T08:04:00-03:00" }),
        ],
      }),
    );
    expect(view).toEqual({
      turnCount: 2,
      firstText: "Monte meus treinos",
      firstAt: "2026-11-28T07:42:00-03:00",
      lastAt: "2026-11-28T08:04:00-03:00",
      progress: undefined,
    });
  });

  it("com o ultimo turno rodando, nao ha hora de fim e o passo em curso vem do pedido", () => {
    const view = chatConversationOf(
      conversation({
        status: "running",
        progress: "Editando a tarefa de quinta",
        turns: [turn({ id: "t1" }), turn({ id: "t2", status: "running", finishedAt: undefined })],
      }),
    );
    expect(view.lastAt).toBeNull();
    expect(view.progress).toBe("Editando a tarefa de quinta");
  });

  it("sem o passo em curso depois que o turno termina", () => {
    const view = chatConversationOf(conversation({ progress: "velho", turns: [turn({ id: "t1" })] }));
    expect(view.progress).toBeUndefined();
  });

  it("sem lista de turnos, a conversa e o proprio pedido", () => {
    const view = chatConversationOf(conversation({ text: "Oi", turns: undefined }));
    expect(view).toMatchObject({ turnCount: 1, firstText: "Oi", firstAt: "2026-11-28T07:42:00-03:00", lastAt: "2026-11-28T08:04:00-03:00" });
  });
});

describe("momentOfDay", () => {
  const now = new Date("2026-11-28T15:00:00-03:00");
  it("hoje fica so com a hora", () => expect(momentOfDay("2026-11-28T07:42:00-03:00", now)).toBe("07:42"));
  it("outro dia traz o dia", () => expect(momentOfDay("2026-11-27T21:12:00-03:00", now)).toBe("ontem, 21:12"));
});
