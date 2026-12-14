import type { TaskCardDto } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import { agentCardFixture } from "@/test/agent-card-fixture";
import { projectFixture } from "@/test/project-fixture";
import {
  cardDurationLabel,
  cardIsOverdue,
  cardWhenLabel,
  cardWhenParts,
  recurrenceRuleLabel,
  visibleRowTags,
} from "./card-text";

// Relogio e fuso fixos: a timeline formata no America/Sao_Paulo (-03:00).
const NOW = new Date("2026-11-14T10:00:00-03:00");

function card(overrides: Partial<TaskCardDto> = {}): TaskCardDto {
  return {
    id: "ev-1",
    actor: "human",
    kind: "common",
    status: "todo",
    priority: "medium",
    name: "Revisar proposta",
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

describe("cardWhenLabel", () => {
  it("mostra o dia e a hora de um a fazer com hora, sem o antigo status agendado", () => {
    const label = cardWhenLabel(card({ startedAt: "2026-11-14T09:00:00-03:00" }), NOW);
    expect(label).toBe("Hoje, 09:00");
    expect(label).not.toMatch(/agendad/i);
  });

  it("mostra so o dia quando o inicio e a meia-noite local", () => {
    expect(cardWhenLabel(card({ startedAt: "2026-11-14T00:00:00-03:00" }), NOW)).toBe("Hoje");
  });

  it("diz 'Era ontem' para um a fazer cujo dia passou, e ele conta como atrasado", () => {
    const yesterday = card({ startedAt: "2026-11-13T09:00:00-03:00" });
    expect(cardWhenLabel(yesterday, NOW)).toBe("Era ontem");
    expect(cardIsOverdue(yesterday, NOW)).toBe(true);
  });

  it("diz a data para um a fazer vencido ha mais de um dia", () => {
    const older = card({ startedAt: "2026-11-11T00:00:00-03:00" });
    expect(cardWhenLabel(older, NOW)).toBe("Era 11 nov");
    expect(cardIsOverdue(older, NOW)).toBe(true);
  });

  it("um a fazer de hoje nao esta atrasado", () => {
    expect(cardIsOverdue(card({ startedAt: "2026-11-14T09:00:00-03:00" }), NOW)).toBe(false);
  });

  it("mostra o prazo da tarefa longa, sem data de inicio", () => {
    const longTask = card({ longRunning: true, estimatedFinishAt: "2026-11-30T00:00:00-03:00" });
    expect(cardWhenLabel(longTask, NOW)).toBe("Prazo 30 nov");
    expect(cardIsOverdue(longTask, NOW)).toBe(false);
  });

  it("tarefa longa com o prazo vencido continua mostrando o prazo e conta como atrasada", () => {
    const late = card({ longRunning: true, estimatedFinishAt: "2026-11-13T00:00:00-03:00" });
    expect(cardWhenLabel(late, NOW)).toBe("Prazo 13 nov");
    expect(cardIsOverdue(late, NOW)).toBe(true);
  });

  it("tarefa longa concluida com prazo passado nao esta atrasada", () => {
    const done = card({
      status: "done",
      longRunning: true,
      estimatedFinishAt: "2026-11-01T00:00:00-03:00",
    });
    expect(cardIsOverdue(done, NOW)).toBe(false);
  });

  it("tarefa sem data mostra 'Sem data'", () => {
    expect(cardWhenLabel(card({ status: undefined }), NOW)).toBe("Sem data");
  });

  it("ocorrencia de serie mostra a regra no lugar do horario quando a lista pede", () => {
    const occurrence = card({
      status: "todo",
      startedAt: "2026-11-14T18:00:00-03:00",
      recurrence: {
        id: "rec-1",
        occurrenceOn: "2026-11-14",
        detached: false,
        rule: {
          frequency: "daily",
          interval: 1,
          timeOfDay: "18:00",
          timeZone: "America/Sao_Paulo",
          startsOn: "2026-11-01",
        },
      },
    });
    expect(cardWhenLabel(occurrence, NOW, { ruleInPlaceOfTime: true })).toBe("Todo dia, 18:00");
  });

  it("ocorrencia desligada da serie nao mostra a regra", () => {
    const detached = card({
      startedAt: "2026-11-14T19:00:00-03:00",
      recurrence: {
        id: "rec-1",
        occurrenceOn: "2026-11-14",
        detached: true,
        rule: {
          frequency: "daily",
          interval: 1,
          timeOfDay: "18:00",
          timeZone: "America/Sao_Paulo",
          startsOn: "2026-11-01",
        },
      },
    });
    expect(cardWhenLabel(detached, NOW, { ruleInPlaceOfTime: true })).toBe("Hoje, 19:00");
  });

  it("serie semanal lista os dias do bitmask", () => {
    const weekly = card({
      startedAt: "2026-11-16T18:30:00-03:00",
      recurrence: {
        id: "rec-2",
        occurrenceOn: "2026-11-16",
        detached: false,
        rule: {
          frequency: "weekly",
          interval: 1,
          // segunda (bit 1), quarta (bit 3) e sexta (bit 5)
          byWeekday: 2 + 8 + 32,
          timeOfDay: "18:30",
          timeZone: "America/Sao_Paulo",
          startsOn: "2026-11-02",
        },
      },
    });
    expect(cardWhenLabel(weekly, NOW, { ruleInPlaceOfTime: true })).toBe("Seg, qua e sex, 18:30");
  });

  it("tarefa de agente em execucao mostra o tempo decorrido desde o inicio", () => {
    const running = agentCardFixture({ id: "a", status: "running", startedAt: "2026-11-14T09:48:00-03:00" });
    expect(cardWhenLabel(running, NOW)).toBe("há 12 min");
  });

  it("tarefa de agente na fila mostra 'na fila' com o tempo decorrido", () => {
    const queued = agentCardFixture({ id: "a", status: "queued", startedAt: "2026-11-14T09:57:00-03:00" });
    expect(cardWhenLabel(queued, NOW)).toBe("na fila · há 3 min");
  });

  it("tarefa de agente aguardando mostra 'aguarda sua resposta'", () => {
    const waiting = agentCardFixture({ id: "a", status: "waiting", startedAt: "2026-11-14T09:12:00-03:00" });
    expect(cardWhenLabel(waiting, NOW)).toBe("aguarda sua resposta");
  });
});

describe("cardDurationLabel", () => {
  it("e o fim planejado menos o inicio, em horas e minutos", () => {
    expect(
      cardDurationLabel(card({ startedAt: "2026-11-14T09:00:00-03:00", estimatedFinishAt: "2026-11-14T10:30:00-03:00" })),
    ).toBe("1h30");
  });

  it("abaixo de uma hora mostra so minutos, e em hora cheia mostra so horas", () => {
    expect(
      cardDurationLabel(card({ startedAt: "2026-11-14T09:00:00-03:00", estimatedFinishAt: "2026-11-14T09:50:00-03:00" })),
    ).toBe("50 min");
    expect(
      cardDurationLabel(card({ startedAt: "2026-11-14T09:00:00-03:00", estimatedFinishAt: "2026-11-14T11:00:00-03:00" })),
    ).toBe("2h");
  });

  it("sem os dois instantes nao ha duracao", () => {
    expect(cardDurationLabel(card({ startedAt: "2026-11-14T09:00:00-03:00" }))).toBeNull();
    expect(cardDurationLabel(card({ estimatedFinishAt: "2026-11-14T10:00:00-03:00" }))).toBeNull();
  });

  it("dia sem hora e tarefa longa nao tem duracao", () => {
    expect(
      cardDurationLabel(card({ startedAt: "2026-11-14T00:00:00-03:00", estimatedFinishAt: "2026-11-14T10:00:00-03:00" })),
    ).toBeNull();
    expect(
      cardDurationLabel(card({ longRunning: true, startedAt: "2026-11-14T09:00:00-03:00", estimatedFinishAt: "2026-11-30T00:00:00-03:00" })),
    ).toBeNull();
  });
});

describe("visibleRowTags", () => {
  it("corta as tags que cabem na fileira e conta o excedente", () => {
    expect(visibleRowTags(["a", "b", "c", "d", "e"], 3)).toEqual({ visible: ["a", "b", "c"], hidden: 2 });
  });

  it("sem excedente, não há +N", () => {
    expect(visibleRowTags(["a", "b"], 3)).toEqual({ visible: ["a", "b"], hidden: 0 });
    expect(visibleRowTags([], 3)).toEqual({ visible: [], hidden: 0 });
  });
});

describe("recurrenceRuleLabel", () => {
  it("descreve a frequencia diaria com o horario", () => {
    expect(
      recurrenceRuleLabel({ frequency: "daily", interval: 1, timeOfDay: "18:00", timeZone: "America/Sao_Paulo", startsOn: "2026-11-01" }),
    ).toBe("Todo dia, 18:00");
  });
});

describe("cardWhenParts", () => {
  it("separa o relativo do absoluto: hoje, daqui a dias e atrasada", () => {
    expect(cardWhenParts(card({ startedAt: "2026-11-14T18:30:00-03:00" }), NOW)).toEqual({ relative: "hoje", overdue: false, absolute: "18:30" });
    expect(cardWhenParts(card({ startedAt: "2026-11-17T09:00:00-03:00" }), NOW)).toEqual({ relative: "em 3 dias", overdue: false, absolute: "17/11, 09:00" });
    expect(cardWhenParts(card({ startedAt: "2026-11-13T18:00:00-03:00" }), NOW)).toEqual({ relative: "atrasada 1 dia", overdue: true, absolute: "13/11, 18:00" });
  });

  it("o dia sem hora escreve só a data", () => {
    expect(cardWhenParts(card({ startedAt: "2026-11-20T00:00:00-03:00" }), NOW)).toMatchObject({ relative: "em 6 dias", absolute: "20/11" });
  });

  it("só a Em aberto atrasa: a feita de um dia passado diz só a data", () => {
    const past = { startedAt: "2026-11-13T18:00:00-03:00" };
    expect(cardWhenParts(card({ ...past, status: "done" }), NOW)).toEqual({ overdue: false, absolute: "13/11, 18:00" });
    expect(cardWhenParts(card({ ...past, status: undefined }), NOW)?.overdue).toBe(false);
  });

  it("a tarefa longa conta pelo prazo; sem data, nada", () => {
    expect(cardWhenParts(card({ longRunning: true, estimatedFinishAt: "2026-11-16T00:00:00-03:00" }), NOW)).toMatchObject({ relative: "prazo em 2 dias", overdue: false });
    expect(cardWhenParts(card(), NOW)).toBeNull();
  });
});
