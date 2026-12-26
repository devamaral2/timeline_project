import { describe, expect, it } from "vitest";
import { grounded, pickCandidates } from "./fast-write";

const candidates = [{ id: "t1", name: "Jantar com a Bia", kind: "common", startedAt: "2026-12-20T20:00:00-03:00" }];
const projects = ["diario", "Casa"];
const check = (message: string, intent: Parameters<typeof grounded>[0]) => grounded(intent, { message, candidates, projects });

describe("grounded", () => {
  it("aceita o que o pedido diz", () => {
    expect(check("Amanhã tenho dentista às 9h.", { op: "create", name: "Dentista", day: "amanha", time: "09:00" })).toBe(true);
    expect(check("Cria comprar tinta no projeto Casa", { op: "create", name: "Comprar tinta", project: "Casa" })).toBe(true);
    expect(check("Reunião de pais no projeto Escola na quinta às 19h", { op: "create", name: "Reunião de pais", day: "quinta", time: "19:00", project: "Escola" })).toBe(true);
    expect(check("Corrida toda segunda e quarta às 7h", { op: "series", name: "Corrida", weekdays: ["segunda", "quarta"], time: "07:00" })).toBe(true);
    expect(check("Passa o jantar para sexta no mesmo horário", { op: "reschedule", target: 1, day: "sexta", time: "20:00" })).toBe(true);
    expect(check("Já paguei o aluguel.", { op: "complete", target: 1 })).toBe(true);
    expect(check("Move o jantar para o projeto Casa", { op: "move", target: 1, project: "Casa" })).toBe(true);
    expect(check("Anota no diário que choveu", { op: "note", text: "choveu", project: "diario" })).toBe(true);
  });

  it("recusa hora, dia ou projeto inventados e a pergunta que viraria conclusao", () => {
    // O caso real da avaliacao: "acrescenta ovos na lista de compras" virou tarefa as 18:48 num projeto novo.
    expect(check("Acrescenta ovos na lista de compras.", { op: "create", name: "Ovos", day: "hoje", time: "18:48", project: "Lista de compras" })).toBe(false);
    expect(check("Cria comprar tinta", { op: "create", name: "Comprar tinta", day: "sexta" })).toBe(false);
    expect(check("Cria comprar tinta", { op: "create", name: "Comprar tinta", project: "Reforma" })).toBe(false);
    expect(check("Eu já paguei o aluguel?", { op: "complete", target: 1 })).toBe(false);
    expect(check("Muda o jantar para amanhã", { op: "reschedule", target: 1, day: "amanha", time: "21:00" })).toBe(false);
    // Um projeto que existe, mas que o pedido nao diz (nem dentro de outra palavra), tambem e inventado.
    expect(check("Cria comprar tinta", { op: "create", name: "Comprar tinta", project: "Casa" })).toBe(false);
    expect(check("Cria o convite do casamento", { op: "create", name: "Convite", project: "Casa" })).toBe(false);
    expect(check("Anota a senha do portão", { op: "note", text: "x", project: "Casa" })).toBe(false);
    expect(check("Move o jantar", { op: "move", target: 1, project: "Casa" })).toBe(false);
    expect(check("Já paguei o aluguel? marca aí", { op: "cancel", target: 1 })).toBe(false);
  });
});

describe("pickCandidates", () => {
  it("poe primeiro as que dividem palavras com o pedido e corta em 8", () => {
    const now = new Date("2026-12-20T21:00:00Z");
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `t${index}`, name: `Tarefa ${index}`, kind: "common", status: "todo" }));
    const picked = pickCandidates([...many, { id: "x", name: "Pagar o aluguel", kind: "common", status: "todo" }], "já paguei o aluguel", now);
    expect(picked).toHaveLength(8);
    expect(picked[0]?.id).toBe("x");
  });
});
