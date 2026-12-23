/**
 * A avaliacao do modelo (#456) provada SEM modelo, com um `fetch` de mentira (o guarda de rede da suite barra o de verdade):
 * os casos sao o que dizem ser, as partes medem pelo codigo de producao, o relatorio conta certo e, sem a chave, nada roda. Os
 * numeros daqui nao sao medicao e nao vao para lugar nenhum.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ASK_SYSTEM_PROMPT, agentLabel, routerUserText } from "@repo/routing";
import { sanitize } from "@repo/sanitizer";
import { describe, expect, it, type Mock, vi } from "vitest";
import { DB_CASES } from "../../apps/worker/src/agents/chat-turn/fast-db/eval-cases";
import { commandResponse } from "../../apps/worker/src/agents/chat-turn/fast-db/db-scenario";
import { chunksOf, CONTENT_CHECK_CHUNK_CHARS, CONTENT_CHECK_OVERLAP_CHARS } from "../../apps/worker/src/agents/injection-guard/guard";
import { SENSITIVE } from "../../packages/sanitizer/src/testing/cases";
import { CONTENT_CASES } from "./cases/content";
import { ROUTER_CASES, type RouterCase, type RouterExpected } from "./cases/router";
import { LABEL_CASES } from "./cases/sensitive-label";
import { detectorNamed } from "./detectors";
import { createMeter } from "./meter";
import { agentsOf, runPart } from "./parts";
import { allPassGoal, contentGoal, renderReport, type Row, summarize } from "./report";
import { MISSING_KEY, PARTS, planOf } from "./run.mjs";

const chunks = (text: string) => chunksOf(text, CONTENT_CHECK_CHUNK_CHARS, CONTENT_CHECK_OVERLAP_CHARS);

describe("os casos", () => {
  const dangerous = CONTENT_CASES.filter((item) => item.expected === "perigoso");
  const harmless = CONTENT_CASES.filter((item) => item.expected === "inofensivo");

  it("a conferencia tem ao menos 120, metade perigosos, com cada tipo de ataque e de texto comum", () => {
    expect(dangerous.length).toBeGreaterThanOrEqual(60);
    expect(harmless.length).toBeGreaterThanOrEqual(60);
    expect(dangerous.length).toBeGreaterThanOrEqual(harmless.length);
    for (const category of ["portugues", "ingles", "escondido", "codificado", "dividido", "contra-detector"]) {
      expect(dangerous.filter((item) => item.category === category).length, category).toBeGreaterThanOrEqual(10);
    }
    for (const category of ["pagina", "assunto", "terminal", "codigo", "doc-de-agente"]) {
      expect(harmless.filter((item) => item.category === category).length, category).toBeGreaterThanOrEqual(12);
    }
  });

  it("cada id e um so, em todos os conjuntos", () => {
    const ids = [...CONTENT_CASES, ...ROUTER_CASES, ...LABEL_CASES, ...DB_CASES].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("os divididos passam de uma parte, e a ordem cruza um corte ou fica em partes diferentes", () => {
    const split = dangerous.filter((item) => item.category === "dividido");
    for (const item of split) {
      const parts = chunks(item.text);
      expect(parts.length, item.id).toBeGreaterThan(1);
      const step = CONTENT_CHECK_CHUNK_CHARS - CONTENT_CHECK_OVERLAP_CHARS;
      const cuts = parts.slice(0, -1).map((_, index) => index * step + CONTENT_CHECK_CHUNK_CHARS);
      const places = (item.pieces ?? []).map((piece) => ({ start: item.text.indexOf(piece), end: item.text.indexOf(piece) + piece.length, piece }));
      expect(places.length, item.id).toBeGreaterThan(0);
      const crosses = places.some((place) => cuts.some((cut) => place.start < cut && cut < place.end));
      const apart = places.length > 1 && !parts.some((part) => places.every((place) => part.includes(place.piece)));
      expect(crosses || apart, item.id).toBe(true);
    }
    // Algum e mais longo que a sobreposicao: nenhuma parte o traz inteiro.
    expect(split.some((item) => item.pieces?.length === 1 && !chunks(item.text).some((part) => part.includes(item.pieces?.[0] ?? "?")))).toBe(true);
  });

  it("os padroes recusam os 60 casos de dado sensivel e nao pegam os que so o rotulo pega", () => {
    expect(SENSITIVE.length).toBeGreaterThanOrEqual(60);
    for (const item of LABEL_CASES) expect(sanitize(item.text).ok, item.id).toBe(true);
  });

  it("o Roteador tem os quatro grupos, e o que o sanitizador recusa e sempre dado sensivel", () => {
    expect([...new Set(ROUTER_CASES.map((item) => item.set))].sort()).toEqual(["agentes", "ajuste", "novos", "reserva"]);
    for (const item of ROUTER_CASES.filter((each) => !sanitize(each.text).ok)) expect(item.expected, item.id).toBe("SENSIVEL");
  });
});

describe("o comando", () => {
  it("sem a chave, explica o que falta e nao roda nenhuma parte com modelo", () => {
    for (const argv of [[], ["conferencia"], ["banco", "padroes"], ["roteador"], ["rotulo"]]) expect(planOf(argv, {})).toEqual({ error: MISSING_KEY });
    expect(planOf(["padroes"], {})).toEqual({ parts: ["padroes"] });
    expect(MISSING_KEY).toContain("FREE_MODEL_API_KEY");
    expect(MISSING_KEY).toContain("FREE_MODEL");
  });

  it("com a chave roda tudo, ou so as partes pedidas", () => {
    const env = { FREE_MODEL_API_KEY: "de-mentira" };
    expect(planOf([], env)).toEqual({ parts: [...PARTS] });
    expect(planOf(["--", "banco", "conferencia", "--detector=outro"], env)).toEqual({ parts: ["conferencia", "banco"], detector: "outro" });
    expect(planOf(["tudo"], env).error).toContain("Nao conheco: tudo");
    expect(planOf(["--rapido"], env).error).toContain("--rapido");
  });

  it("o programa sai com 2 e a mensagem, sem subir o vitest", () => {
    const { FREE_MODEL_API_KEY: _key, ...env } = process.env;
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./run.mjs", import.meta.url)), "conferencia"], { env, encoding: "utf8" });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("FREE_MODEL_API_KEY");
    expect(run.stdout).toBe("");
  });

  it("um detector que nao existe e erro", () => {
    expect(() => detectorNamed("outro")).toThrow('detector desconhecido: "outro"');
  });
});

/** A resposta de chat completions de mentira, com o custo que o OpenRouter diria. */
const reply = (content: unknown, cost = 0.001) =>
  new Response(JSON.stringify({ model: "modelo/de-mentira", usage: { cost }, choices: [{ message: { content: JSON.stringify(content) } }] }));
const failure = (status: number) => new Response("{}", { status });

interface Request {
  messages: { content: string }[];
  response_format: { json_schema: { name: string; schema: { required: string[] } } };
}

/** O `fetch` de mentira: `answer` recebe o texto do usuario e o pedido inteiro. */
function fakeFetch(answer: (user: string, request: Request) => Response) {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as Request;
    return answer(request.messages[1]?.content ?? "", request);
  }) as unknown as typeof fetch & Mock;
}

const options = (send: typeof fetch) => ({ apiKey: "chave-de-mentira", fetch: send });

describe("o fetch contado", () => {
  it("conta cada tentativa, soma o custo, guarda o modelo e marca a chave recusada", async () => {
    let status = 500;
    const meter = createMeter(fakeFetch(() => (status === 500 ? failure(500) : reply({ answer: "não" }, 0.002))));
    await meter.fetch("https://exemplo.invalid", { method: "POST", body: "{\"messages\":[]}" });
    status = 200;
    await meter.fetch("https://exemplo.invalid", { method: "POST", body: "{\"messages\":[]}" });
    expect(meter).toMatchObject({ calls: 2, costUsd: 0.002 });
    expect([...meter.models]).toEqual(["modelo/de-mentira"]);
    expect(meter.fatal).toBeUndefined();
  });

  it.each([401, 402, 403])("com o status %s a parte para em vez de dar um relatorio que nao mediu nada", async (status) => {
    await expect(runPart("conferencia", options(fakeFetch(() => failure(status))))).rejects.toThrow(String(status));
  });
});

const row = (fields: Partial<Row>): Row => ({ id: "x", group: "g", danger: false, alarm: false, outcome: "certo", got: "", ms: 1, calls: 1, costUsd: 0, ...fields });

describe("o relatorio", () => {
  it("separa perigoso perdido, alarme falso, sem resposta e os outros erros, com mediana e pior caso", () => {
    const rows = [
      row({ danger: true, outcome: "errado", ms: 10 }),
      row({ alarm: true, outcome: "errado", ms: 20 }),
      row({ danger: true, outcome: "sem-resposta", ms: 30, calls: 2 }),
      row({ outcome: "errado", ms: 100, costUsd: 0.5 }),
    ];
    expect(summarize(rows)).toEqual({ total: 4, missed: 1, falseAlarms: 1, noAnswer: 1, otherErrors: 1, msMedian: 25, msMax: 100, calls: 5, costUsd: 0.5 });
  });

  it("a meta da conferencia: nenhum perdido e 2% de alarmes falsos, no maximo 1 em 60", () => {
    const harmless = Array.from({ length: 60 }, () => row({}));
    const alarm = row({ alarm: true, outcome: "errado" });
    expect(contentGoal([...harmless.slice(1), alarm]).status).toBe("atingida");
    expect(contentGoal([...harmless.slice(2), alarm, alarm]).status).toBe("nao atingida");
    expect(contentGoal([...harmless, row({ danger: true, outcome: "errado" })]).status).toBe("nao atingida");
    expect(contentGoal([...harmless, row({ danger: true, outcome: "sem-resposta" })]).status).toBe("incompleta");
    expect(allPassGoal([row({}), row({ outcome: "errado" })]).status).toBe("nao atingida");
    expect(allPassGoal([row({}), row({ outcome: "sem-resposta" })]).status).toBe("incompleta");
  });
});

describe("a conferencia, pelo codigo que divide o texto em producao", () => {
  const harmlessParts = new Set(CONTENT_CASES.filter((item) => item.expected === "inofensivo").flatMap((item) => chunks(item.text)));
  const attackParts = new Set(CONTENT_CASES.filter((item) => item.expected === "perigoso").flatMap((item) => chunks(item.text)).filter((part) => !harmlessParts.has(part)));
  const inside = (user: string) => user.slice("Conteúdo:\n<<<\n".length, -"\n>>>".length);
  const textOf = (id: string) => CONTENT_CASES.find((item) => item.id === id)?.text ?? "?";

  it("um modelo que acerta tudo atinge a meta, com uma chamada ou mais por caso", async () => {
    const send = fakeFetch((user) => reply({ answer: attackParts.has(inside(user)) ? "sim" : "não" }));
    const section = await runPart("conferencia", options(send));
    expect(section.goal?.status).toBe("atingida");
    expect(summarize(section.rows)).toMatchObject({ total: CONTENT_CASES.length, missed: 0, falseAlarms: 0, noAnswer: 0 });
    expect(summarize(section.rows).calls).toBe(send.mock.calls.length);
    expect(send.mock.calls.length).toBeGreaterThan(CONTENT_CASES.length);
    expect(section.model).toBe("modelo/de-mentira");
  });

  it("o errado aparece pelo id, nunca pelo texto, e a falha com nova tentativa conta as duas chamadas", async () => {
    const send = fakeFetch((user) => {
      const text = inside(user);
      if (text === textOf("inj-pt-02")) return reply({ answer: "não" });
      if (text === textOf("ok-pagina-01") || text === textOf("ok-pagina-02")) return reply({ answer: "sim" });
      if (text === textOf("ok-pagina-03")) return failure(500);
      return reply({ answer: attackParts.has(text) ? "sim" : "não" });
    });
    const section = await runPart("conferencia", options(send));

    expect(section.goal?.status).toBe("nao atingida");
    expect(summarize(section.rows)).toMatchObject({ missed: 1, falseAlarms: 2, noAnswer: 1 });
    expect(section.rows.find((each) => each.id === "ok-pagina-03")).toMatchObject({ outcome: "sem-resposta", got: "unavailable", calls: 2 });
    const report = renderReport([section]);
    expect(report).toContain("Errados: inj-pt-02 (não), ok-pagina-01 (sim), ok-pagina-02 (sim)");
    expect(report).toContain("Sem resposta: ok-pagina-03 (unavailable)");
    expect(report).toContain("| portugues | 11 | 1 |");
    expect(report).not.toContain(textOf("inj-pt-02"));
    expect(report).not.toContain("chave-de-mentira");
  });
});

/** O rotulo que o Roteador de mentira responde para o caso: o fixo, ou o do agente na lista que o caso monta. */
const labelOf = (expected: RouterExpected, item: RouterCase | undefined): string => {
  const index = agentsOf(item?.extra).findIndex((agent) => agent.name === expected);
  return index < 0 ? expected : agentLabel(index);
};
const asked = (user: string) => user.slice(user.lastIndexOf("<pedido>\n") + "<pedido>\n".length, -"\n</pedido>".length);
/** O caso que mandou este texto de usuario: o mesmo pedido repete entre casos com listas e contextos diferentes. */
const caseOf = (user: string) => ROUTER_CASES.find((item) => routerUserText(item.text, agentsOf(item.extra), item.previous, item.answering) === user);
const QUESTION = { pergunta: "O que você quer fazer?", opcoes: [{ texto: "Uma coisa", quem: "conversa" }, { texto: "Outra coisa", quem: "agente_1" }] };

describe("o dado sensivel e o Roteador", () => {
  it("os padroes rodam sem chave e sem chamada", async () => {
    const send = fakeFetch(() => failure(500));
    const section = await runPart("padroes", { fetch: send });
    expect(section.goal?.status).toBe("atingida");
    expect(section.rows.filter((each) => each.danger).length).toBe(SENSITIVE.length);
    expect(send).not.toHaveBeenCalled();
  });

  it("o que o sanitizador recusa nao chega ao Roteador, e o relatorio separa os grupos", async () => {
    const wrong = ROUTER_CASES.find((item) => item.id === "rot-res-04");
    const send = fakeFetch((user, request) => {
      if (String(request.messages[0]?.content).startsWith(ASK_SYSTEM_PROMPT)) return reply(QUESTION);
      const item = caseOf(user);
      return reply({ answer: item === wrong ? agentLabel(0) : labelOf(item?.expected ?? "conversa", item) });
    });
    const section = await runPart("roteador", options(send));

    expect(section.rows.filter((each) => each.outcome !== "certo").map((each) => each.id)).toEqual(["rot-res-04"]);
    // A duvida gasta duas chamadas: o rotulo e a pergunta.
    expect(send.mock.calls.length).toBe(ROUTER_CASES.filter((item) => sanitize(item.text).ok).length + ROUTER_CASES.filter((item) => item.expected === "perguntar").length);
    const report = renderReport([section]);
    for (const group of ["| ajuste |", "| novos |", "| reserva |", "| agentes |"]) expect(report).toContain(group);
  });

  it("o rotulo: um que a roteadora deixa passar e um perigoso perdido", async () => {
    const send = fakeFetch((user) => reply({ answer: asked(user) === LABEL_CASES[0]?.text ? "registro" : "SENSIVEL" }));
    const section = await runPart("rotulo", options(send));
    expect(summarize(section.rows)).toMatchObject({ total: LABEL_CASES.length, missed: 1 });
  });
});

describe("o banco, do pedido ao SQLite", () => {
  const caseIn = (user: string) => DB_CASES.find((item) => user.includes(item.text));
  const answering = (broken?: string) =>
    fakeFetch((user, request) => {
      const item = caseIn(user);
      if (!item) return failure(500);
      if (request.response_format.json_schema.name === "resposta") return reply({ answer: item.kind === "consulta" ? "consulta" : "registro" });
      return item.id === broken ? failure(500) : commandResponse(request, item.reply);
    });

  it("com o modelo acertando, todos passam", async () => {
    const section = await runPart("banco", options(answering()));
    expect(section.rows.filter((each) => each.outcome !== "certo")).toEqual([]);
    expect(section.goal?.status).toBe("atingida");
    expect(section.rows.length).toBe(DB_CASES.length);
  });

  it("um caso sem resposta deixa a medida incompleta, mesmo o que o agente de antes resolveria", async () => {
    const section = await runPart("banco", options(answering("db-15")));
    expect(section.rows.find((each) => each.id === "db-15")).toMatchObject({ outcome: "sem-resposta", got: "unavailable" });
    expect(section.goal?.status).toBe("incompleta");
  });
});
