import type { TaskCardDto } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import {
  cardDurationLabel,
  cardIsOverdue,
  cardRunDurationLabel,
  cardWhenCompactLabel,
  cardWhenLabel,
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
    project: { id: "project-1", name: "diario", personal: true },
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
    expect(cardWhenLabel(card({ status: "toDefine" }), NOW)).toBe("Sem data");
  });

  it("ocorrencia de serie mostra a regra no lugar do horario quando a lista pede", () => {
    const occurrence = card({
      actor: "agent",
      kind: "cron",
      status: "queued",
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
    const running = card({ actor: "agent", kind: "request", status: "running", startedAt: "2026-11-14T09:48:00-03:00" });
    expect(cardWhenLabel(running, NOW)).toBe("há 12 min");
  });

  it("tarefa de agente na fila mostra 'na fila' com o tempo decorrido", () => {
    const queued = card({ actor: "agent", kind: "review_request", status: "queued", startedAt: "2026-11-14T09:57:00-03:00" });
    expect(cardWhenLabel(queued, NOW)).toBe("na fila · há 3 min");
  });

  it("tarefa de agente aguardando mostra 'aguarda sua resposta'", () => {
    const waiting = card({ actor: "agent", kind: "build_request", status: "waiting", startedAt: "2026-11-14T09:12:00-03:00" });
    expect(cardWhenLabel(waiting, NOW)).toBe("aguarda sua resposta");
  });

  it("vídeo esperando o serviço local mostra 'aguarda a transcrição'", () => {
    const video = card({
      actor: "agent", kind: "save_content_with_transcription", status: "awaiting_transcription", startedAt: "2026-11-14T09:12:00-03:00",
    });
    expect(cardWhenLabel(video, NOW)).toBe("aguarda a transcrição");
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

describe("cardRunDurationLabel", () => {
  const running = (overrides: Partial<TaskCardDto> = {}) =>
    card({
      actor: "agent",
      kind: "request",
      status: "running",
      startedAt: "2026-11-14T09:58:20-03:00",
      ...overrides,
    });

  it("conta ate agora enquanto inicia ou trabalha, em formato compacto", () => {
    expect(cardRunDurationLabel(running(), NOW)).toBe("1m 40s");
    expect(cardRunDurationLabel(running({ status: "starting", startedAt: "2026-11-14T09:42:00-03:00" }), NOW)).toBe("18m");
    expect(cardRunDurationLabel(running({ startedAt: "2026-11-14T08:55:00-03:00" }), NOW)).toBe("1h05");
  });

  it("usa finishedAt quando a execucao terminou", () => {
    expect(
      cardRunDurationLabel(running({ status: "completed", finishedAt: "2026-11-14T10:00:00-03:00" }), NOW),
    ).toBe("1m 40s");
  });

  it("nao ha duracao de execucao para tarefa humana, na fila ou sem inicio", () => {
    expect(cardRunDurationLabel(card({ startedAt: "2026-11-14T09:00:00-03:00" }), NOW)).toBeNull();
    expect(cardRunDurationLabel(running({ status: "queued" }), NOW)).toBeNull();
    expect(cardRunDurationLabel(running({ startedAt: undefined }), NOW)).toBeNull();
    expect(cardRunDurationLabel(running({ status: "completed" }), NOW)).toBeNull();
  });
});

describe("cardWhenCompactLabel", () => {
  it("hoje mostra so a hora; ontem e amanha cabem em uma palavra", () => {
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-14T09:00:00-03:00" }), NOW)).toBe("09:00");
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-13T09:00:00-03:00", status: "doing" }), NOW)).toBe("Ontem");
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-15T09:00:00-03:00" }), NOW)).toBe("Amanhã");
  });

  it("um a fazer vencido diz Ontem ou a data curta", () => {
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-13T09:00:00-03:00" }), NOW)).toBe("Ontem");
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-11T00:00:00-03:00" }), NOW)).toBe("11 nov");
  });

  it("dias distantes mostram a data curta, e o dia sem hora nao leva horario", () => {
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-28T09:00:00-03:00" }), NOW)).toBe("28 nov");
    expect(cardWhenCompactLabel(card({ startedAt: "2026-11-14T00:00:00-03:00" }), NOW)).toBe("Hoje");
  });

  it("agente em execucao conta em minutos, horas e dias", () => {
    expect(cardWhenCompactLabel(card({ actor: "agent", status: "running", startedAt: "2026-11-14T09:48:00-03:00" }), NOW)).toBe("há 12m");
    expect(cardWhenCompactLabel(card({ actor: "agent", status: "running", startedAt: "2026-11-14T07:00:00-03:00" }), NOW)).toBe("há 3h");
    expect(cardWhenCompactLabel(card({ actor: "agent", status: "running", startedAt: "2026-11-11T10:00:00-03:00" }), NOW)).toBe("há 3d");
  });

  it("tarefa longa mostra o prazo curto e a sem data continua Sem data", () => {
    expect(cardWhenCompactLabel(card({ longRunning: true, estimatedFinishAt: "2026-11-30T00:00:00-03:00" }), NOW)).toBe("30 nov");
    expect(cardWhenCompactLabel(card({ status: "toDefine" }), NOW)).toBe("Sem data");
  });
});

describe("visibleRowTags", () => {
  it("sem tags nao ha nada para mostrar", () => {
    expect(visibleRowTags([])).toEqual({ visible: [], hidden: 0 });
  });

  it("mostra todas quando cabem na fileira", () => {
    expect(visibleRowTags(["casa", "leitura"])).toEqual({ visible: ["casa", "leitura"], hidden: 0 });
  });

  it("corta o excedente na contagem +N", () => {
    expect(visibleRowTags(["casa", "leitura", "whatsapp", "viagem", "foco"], 3)).toEqual({
      visible: ["casa", "leitura", "whatsapp"],
      hidden: 2,
    });
  });
});

describe("recurrenceRuleLabel", () => {
  it("descreve a frequencia diaria com o horario", () => {
    expect(
      recurrenceRuleLabel({ frequency: "daily", interval: 1, timeOfDay: "18:00", timeZone: "America/Sao_Paulo", startsOn: "2026-11-01" }),
    ).toBe("Todo dia, 18:00");
  });
});
