import { describe, expect, it } from "vitest";
import { mayBeOwnRecord } from "./own-types";

const text = (key: string, label: string) => ({ key, label, type: "text" as const });
const number = (key: string, label: string, unit?: string) => ({ key, label, type: "number" as const, ...(unit ? { unit } : {}) });
const date = (key: string, label: string) => ({ key, label, type: "date" as const });
const duration = (key: string, label: string) => ({ key, label, type: "duration" as const });

const types = [
  { name: "Conta de luz", fields: [date("vencimento", "Vencimento"), number("valor", "Valor", "R$"), number("consumo", "Consumo", "kWh")] },
  {
    name: "Escalada",
    fields: [date("data", "Data"), text("local", "Local"), duration("duracao", "Duração"), { key: "vias", label: "Vias", type: "list" as const, fields: [text("nome", "Via"), number("altura", "Altura", "m")] }],
  },
  { name: "Leitura", fields: [text("livro", "Livro"), number("paginas", "Páginas"), number("nota", "Nota")] },
];

describe("mayBeOwnRecord", () => {
  it.each([
    "guarda a conta de luz de dezembro: 341,95 reais, 358 kWh, vence 10/01/2027",
    "guarda a de dezembro: 341,95 reais, 358 kWh, vence 10/01/2027",
    "Registra a de hoje",
    "registra mais uma: Cipó, 2h30",
    "guarda dezembro: 341,95 reais",
    "anota a de dezembro: 341,95 e 358",
    "salva também o de janeiro",
    "dezembro veio R$ 1.287,40 com 1.358 kWh",
    "358 kWh e 341,95 na de dezembro",
    "vencimento;valor;consumo\n10/01/2027;341,95;358",
    "a conta que vence amanhã é de 341,95 reais, 358 kWh",
    "paguei a conta de luz de dezembro, 341,95",
    "conta de luz 341,95",
    "fiz uma escalada hoje no Cipó",
    "hoje foram 3 vias em 2h30",
    "40 páginas hoje, nota 9",
    "registra a leitura de hoje",
    "guarda as contas de luz: 301,20 e 341,95",
  ])("segue o agente de escrita: %j", (message) => {
    expect(mayBeOwnRecord(message, types)).toBe(true);
  });

  it.each([
    "reunião amanhã às 15h",
    "anota: ideia de app",
    "marca escalada sábado às 9h",
    "marca escalada sábado 9h",
    "marca escalada dia 26/12 das 9h às 11h",
    "agenda a escalada de 2h no dia 26/12",
    "escalada amanhã",
    "escalada às 19h",
    "toda segunda escalada",
    "cancela a escalada de hoje",
    "dentista 10/01 às 9h",
    "já paguei o aluguel",
    "muda o jantar com a Bia para as 21h",
    "comprar 2 kg de carne amanhã",
    "transferir 200 reais para a Ana",
    "acrescenta ovos na lista de compras",
    "salva o contato do João",
    "salva o telefone 99999-0000",
    "reunião no local da obra, levar notas",
    "comprar 3 livros",
  ])("continua no caminho rapido: %j", (message) => {
    expect(mayBeOwnRecord(message, types)).toBe(false);
  });

  it("sem tipos proprios, nada muda", () => {
    expect(mayBeOwnRecord("guarda a conta de luz de dezembro: 341,95 reais, 358 kWh, vence 10/01/2027", [])).toBe(false);
  });
});
