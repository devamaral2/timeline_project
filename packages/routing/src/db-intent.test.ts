import { describe, expect, it } from "vitest";
import { z } from "zod";
import { intentUserText, localInstant, queryIntentSchema, resolveDay, writeIntentSchema } from "./db-intent";

// Domingo, 20/12/2026, 18:00 em Sao Paulo.
const now = new Date("2026-12-20T21:00:00.000Z");

/** A resposta do modelo no formato do esquema: todos os campos, `null` no que o comando nao usa. */
const write = (fields: Record<string, unknown>) => ({ nome: null, texto: null, dia: null, hora: null, dias: null, projeto: null, tarefa: null, ...fields });
const query = (fields: Record<string, unknown>) => ({ dia: null, periodo: null, texto: null, projeto: null, ...fields });

describe("writeIntentSchema", () => {
  it.each([
    [{ op: "criar", nome: "Dentista", dia: "amanha", hora: "09:00" }, { op: "create", name: "Dentista", day: "amanha", time: "09:00" }],
    [{ op: "criar", nome: "Comprar ração", projeto: "Casa" }, { op: "create", name: "Comprar ração", project: "Casa" }],
    [{ op: "criar", nome: "Vacina", dia: "2028-02-29" }, { op: "create", name: "Vacina", day: "2028-02-29" }],
    [{ op: "serie", nome: "Corrida", dias: ["segunda", "quarta", "segunda"], hora: "07:00" }, { op: "series", name: "Corrida", weekdays: ["segunda", "quarta"], time: "07:00" }],
    [{ op: "anotar", texto: "ideia de app", projeto: "Projetos" }, { op: "note", text: "ideia de app", project: "Projetos" }],
    [{ op: "concluir", tarefa: 2 }, { op: "complete", target: 2 }],
    [{ op: "cancelar", tarefa: 3 }, { op: "cancel", target: 3 }],
    [{ op: "horario", tarefa: 4, hora: "21:00" }, { op: "reschedule", target: 4, time: "21:00" }],
    [{ op: "mover", tarefa: 5, projeto: "Banda" }, { op: "move", target: 5, project: "Banda" }],
    [{ op: "outro" }, { op: "other" }],
    // Em `outro` o que o modelo preencher a mais nao importa: o pedido segue o agente de qualquer jeito.
    [{ op: "outro", nome: "x" }, { op: "other" }],
  ])("%j", (fields, intent) => {
    expect(writeIntentSchema(6).parse(write(fields))).toEqual(intent);
  });

  it.each([
    ["campo a mais", { ...write({ op: "criar", nome: "X" }), porque: "x" }],
    ["campo faltando", { op: "criar", nome: "X" }],
    ["tipo errado", write({ op: "concluir", tarefa: "#2" })],
    ["comando que nao existe", write({ op: "apagar", tarefa: 1 })],
    ["tarefa fora da lista", write({ op: "concluir", tarefa: 7 })],
    ["tarefa zero", write({ op: "concluir", tarefa: 0 })],
    ["tarefa quebrada", write({ op: "concluir", tarefa: 1.5 })],
    ["sem a tarefa", write({ op: "cancelar" })],
    ["horario sem dia e sem hora", write({ op: "horario", tarefa: 1 })],
    ["dia fora do formato", write({ op: "criar", nome: "X", dia: "ontem" })],
    ["data que nao existe", write({ op: "criar", nome: "X", dia: "2026-02-30" })],
    ["29 de fevereiro fora do ano bissexto", write({ op: "criar", nome: "X", dia: "2027-02-29" })],
    ["hora fora do formato", write({ op: "criar", nome: "X", hora: "9h" })],
    ["hora que nao existe", write({ op: "criar", nome: "X", hora: "25:00" })],
    ["traco no lugar de null", write({ op: "criar", nome: "X", hora: "-" })],
    ["texto vazio", write({ op: "criar", nome: "  " })],
    ["nome com quebra de linha", write({ op: "criar", nome: "a\nb" })],
    ["nome maior que o do dominio", write({ op: "criar", nome: "a".repeat(201) })],
    ["serie sem dias", write({ op: "serie", nome: "X", dias: [] })],
    ["dia da semana que nao existe", write({ op: "serie", nome: "X", dias: ["feriado"] })],
    ["mover sem projeto", write({ op: "mover", tarefa: 1 })],
    ["duas mudancas de uma vez", write({ op: "horario", tarefa: 1, hora: "21:00", projeto: "Casa" })],
  ])("recusa: %s", (_name, fields) => {
    expect(writeIntentSchema(6).safeParse(fields).success).toBe(false);
  });

  it("sem tarefas na lista, nenhum numero vale", () => {
    expect(writeIntentSchema(0).safeParse(write({ op: "concluir", tarefa: 1 })).success).toBe(false);
  });

  it("vai ao provedor como um objeto fechado, com todos os campos obrigatorios", () => {
    const wire = z.toJSONSchema(writeIntentSchema(6), { io: "input" }) as { type: string; required: string[]; additionalProperties: boolean; properties: Record<string, unknown> };
    expect(wire.type).toBe("object");
    expect(wire.additionalProperties).toBe(false);
    expect(wire.required).toEqual(["op", "nome", "texto", "dia", "hora", "dias", "projeto", "tarefa"]);
    expect(Object.keys(wire.properties)).toEqual(wire.required);
    expect(wire.properties.nome).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
  });
});

describe("queryIntentSchema", () => {
  it.each([
    [{ consulta: "agenda", dia: "amanha" }, { op: "agenda", day: "amanha" }],
    [{ consulta: "pendentes", projeto: "Casa" }, { op: "pending", project: "Casa" }],
    [{ consulta: "pendentes" }, { op: "pending" }],
    [{ consulta: "atrasadas" }, { op: "overdue" }],
    [{ consulta: "concluidas", periodo: "semana" }, { op: "done", period: "semana" }],
    [{ consulta: "buscar", texto: "aluguel" }, { op: "search", text: "aluguel" }],
    [{ consulta: "anotacoes", projeto: "Faculdade" }, { op: "notes", project: "Faculdade" }],
    [{ consulta: "outro" }, { op: "other" }],
  ])("%j", (fields, intent) => {
    expect(queryIntentSchema.parse(query(fields))).toEqual(intent);
  });

  it.each([
    ["campo a mais", { ...query({ consulta: "atrasadas" }), sql: "DELETE" }],
    ["agenda sem dia", query({ consulta: "agenda" })],
    ["data que nao existe", query({ consulta: "agenda", dia: "2026-13-01" })],
    ["periodo que nao existe", query({ consulta: "concluidas", periodo: "ano" })],
    ["busca sem texto", query({ consulta: "buscar" })],
    ["campo que a consulta nao usa", query({ consulta: "atrasadas", projeto: "Casa" })],
  ])("recusa: %s", (_name, fields) => {
    expect(queryIntentSchema.safeParse(fields).success).toBe(false);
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
    const text = intentUserText("cancela o treino", now, { candidates: [{ label: "Treino (dom 20/12 18:00)" }], frame: (list) => `[${list}]` });
    expect(text).toContain("Agora: domingo, 20/12/2026");
    // A lista e conteudo guardado no app: quem chama a marca, e a marca vai em volta dela, nunca do pedido.
    expect(text).toContain("Tarefas da lista:\n[#1 Treino (dom 20/12 18:00)]");
    expect(text.endsWith("<pedido>\ncancela o treino\n</pedido>")).toBe(true);
  });
});
