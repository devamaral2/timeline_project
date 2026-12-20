import { describe, expect, it } from "vitest";
import { intentUserText, localInstant, parseQueryIntent, parseWriteIntent, resolveDay } from "./db-intent";

// Domingo, 20/12/2026, 18:00 em Sao Paulo.
const now = new Date("2026-12-20T21:00:00.000Z");

describe("parseWriteIntent", () => {
  it.each([
    ["criar | Dentista | amanha | 09:00 | -", { op: "create", name: "Dentista", day: "amanha", time: "09:00" }],
    ["criar | Comprar ração | - | - | Casa", { op: "create", name: "Comprar ração", project: "Casa" }],
    ["serie | Corrida | segunda,quarta | 07:00 | -", { op: "series", name: "Corrida", weekdays: ["segunda", "quarta"], time: "07:00" }],
    ["anotar | ideia de app | Projetos", { op: "note", text: "ideia de app", project: "Projetos" }],
    ["concluir | #2", { op: "complete", target: 2 }],
    ["cancelar | #3", { op: "cancel", target: 3 }],
    ["horario | #4 | - | 21:00", { op: "reschedule", target: 4, time: "21:00" }],
    ["mover | #5 | Banda", { op: "move", target: 5, project: "Banda" }],
    ["outro", { op: "other" }],
  ])("%s", (text, intent) => {
    expect(parseWriteIntent(text, 6)).toEqual(intent);
  });

  it.each(["concluir | #7", "horario | #1 | - | -", "criar | X | ontem | - | -", "criar | X | - | 25:00 | -", "mover | #1 | -", "apagar | #1"])(
    "%s vira outro",
    (text) => {
      expect(parseWriteIntent(text, 6)).toEqual({ op: "other" });
    },
  );
});

describe("parseQueryIntent", () => {
  it.each([
    ["agenda | amanha", { op: "agenda", day: "amanha" }],
    ["pendentes | Casa", { op: "pending", project: "Casa" }],
    ["pendentes | -", { op: "pending" }],
    ["atrasadas", { op: "overdue" }],
    ["concluidas | semana", { op: "done", period: "semana" }],
    ["buscar | aluguel", { op: "search", text: "aluguel" }],
    ["anotacoes | Faculdade", { op: "notes", project: "Faculdade" }],
    ["agenda | -", { op: "other" }],
    ["outro", { op: "other" }],
  ])("%s", (text, intent) => {
    expect(parseQueryIntent(text)).toEqual(intent);
  });
});

describe("resolveDay e localInstant", () => {
  it.each([
    ["hoje", "2026-12-20"],
    ["amanha", "2026-12-21"],
    ["depois de amanha", "2026-12-22"],
    ["quinta", "2026-12-24"],
    ["domingo", "2026-12-27"],
    ["2027-01-05", "2027-01-05"],
  ] as const)("%s -> %s", (word, day) => {
    expect(resolveDay(word, now)).toBe(day);
  });

  it("o dia local vira o instante em UTC (UTC-03:00)", () => {
    expect(localInstant("2026-12-21", "09:00")).toBe("2026-12-21T12:00:00.000Z");
  });

  it("a meia-noite UTC ainda e o dia anterior em Sao Paulo", () => {
    expect(resolveDay("hoje", new Date("2026-12-21T01:30:00.000Z"))).toBe("2026-12-20");
  });
});

describe("intentUserText", () => {
  it("leva o agora, a lista numerada e o pedido entre marcas", () => {
    const text = intentUserText("cancela o treino", now, [{ label: "Treino (dom 20/12 18:00)" }]);
    expect(text).toContain("Agora: domingo, 20/12/2026");
    expect(text).toContain("Tarefas da lista:\n#1 Treino (dom 20/12 18:00)");
    expect(text.endsWith("<pedido>\ncancela o treino\n</pedido>")).toBe(true);
  });
});
