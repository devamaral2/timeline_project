import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { sensitiveDataText, type SensitiveDataKind } from "@repo/contracts";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { DatabaseSync } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";
import { as, asAdmin } from "../testing/auth-badges";

/**
 * A API recusa o pedido com dado sensivel antes de gravar (#448): em toda rota que cria um pedido ao agente, nada entra em
 * `agents.db` nem em `app.db` (o worker so pega o que esta no `agents.db`), a resposta diz o tipo sem repetir o valor e o
 * log do bloqueio traz so o tipo e a rota.
 */

const OWNER = "dono-1";

// Os valores vao em pedacos para nenhum parecer um segredo de verdade no repositorio.
const PASSWORD = ["Tr0ub4", "dor&3"].join("");
const PIN = ["48", "21"].join("");
const CPF = ["529.982", ".247-25"].join("");
const CARD = ["4111 1111", " 1111 1111"].join("");
const API_KEY = ["sk-", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6"].join("");

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let agentsDatabasePath: string;
const logs: string[] = [];

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "sensitive-data-"));
  agentsDatabasePath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsDatabasePath).close();
  mkdirSync(join(dir, "files", "skills"), { recursive: true });
  writeFileSync(join(dir, "files", "skills", "resumo.md"), "---\nname: resumo\ndescription: Resume\n---\nResuma.\n");
  app = await createApiTestApp(
    {
      API_DATABASE_PATH: ctx.path,
      AGENT_FILES_DIR: join(dir, "files"),
    },
    {
      agentsDatabasePath,
      logger: { warn: (line: string) => void logs.push(line), error: (line: string, stack?: string) => void logs.push(`${line} ${stack ?? ""}`) },
    },
  );
}, 120_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  logs.length = 0;
});

const call = async (method: string, path: string, body: unknown, headers: Record<string, string> = {}) => {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(OWNER), "content-type": "application/json", ...headers },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
};

/** Todas as linhas de todas as tabelas de um banco: o que nao muda aqui nao foi gravado. */
function rowsOf(path: string): Record<string, unknown[]> {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[];
    return Object.fromEntries(tables.map(({ name }) => [name, database.prepare(`SELECT * FROM "${name}"`).all()]));
  } finally {
    database.close();
  }
}

const snapshot = () => ({ app: rowsOf(ctx.path), agents: rowsOf(agentsDatabasePath) });

const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" };
const schedule = { mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 2, expression: "", timeZone: "America/Sao_Paulo" };

/** Grava uma conversa e uma tarefa agendada inofensivas, para os casos de "proximo turno" e de edicao. */
let conversationId: string;
let scheduledId: string;
beforeAll(async () => {
  const conversation = await call("POST", "/api/requests", { userId: OWNER, text: "me conta uma curiosidade" });
  expect(conversation.status).toBe(202);
  conversationId = conversation.json.requestId as string;
  const scheduled = await call("POST", "/api/requests/scheduled", { name: "Resumo", description: "Resuma o dia", schedule });
  expect(scheduled.status).toBe(201);
  scheduledId = scheduled.json.taskId as string;
}, 60_000);

interface Case {
  route: string;
  method: string;
  path: () => string;
  body: () => unknown;
  value: string;
  kind: SensitiveDataKind;
  headers?: Record<string, string>;
}

const CASES: Array<[string, Case]> = [
  ["mensagem de conversa por passos", {
    route: "POST /api/requests", method: "POST", path: () => "/api/requests",
    body: () => ({ userId: OWNER, text: `minha senha é ${PASSWORD}` }), value: PASSWORD, kind: "password",
  }],
  ["o proximo turno da conversa", {
    route: "POST /api/requests", method: "POST", path: () => "/api/requests",
    body: () => ({ userId: OWNER, text: `paga com o cartão ${CARD}`, sessionId: conversationId, clientMessageId: "msg-2" }), value: CARD, kind: "card",
  }],
  ["mensagem do modo modelo", {
    route: "POST /api/requests/model", method: "POST", path: () => "/api/requests/model",
    body: () => ({ userId: OWNER, text: `o PIN é ${PIN}`, clientMessageId: "msg-3", model: haiku }), value: PIN, kind: "pin",
  }],
  ["edicao de item", {
    route: "POST /api/requests/edit", method: "POST", path: () => "/api/requests/edit",
    body: () => ({ userId: OWNER, text: `anote meu CPF ${CPF}`, entityType: "task", entityId: "tarefa1" }), value: CPF, kind: "cpf",
  }],
  ["voz", {
    route: "POST /api/requests/voice", method: "POST", path: () => "/api/requests/voice",
    body: () => ({ transcript: `minha senha é ${PASSWORD}`, clientMessageId: "voz-1" }), value: PASSWORD, kind: "password",
  }],
  ["edicao de arquivo de agente", {
    route: "POST /api/ai/config/edit-request", method: "POST", path: () => "/api/ai/config/edit-request",
    body: () => ({ path: "skills/resumo.md", request: `use a chave ${API_KEY}`, clientMessageId: "arquivo-1" }), value: API_KEY, kind: "api_key",
    // So quem tem o papel admin chega a checagem do texto (#461).
    headers: asAdmin(OWNER),
  }],
  ["execucao avulsa", {
    route: "POST /api/agent-runs", method: "POST", path: () => "/api/agent-runs",
    body: () => ({ prompt: `minha senha é ${PASSWORD}` }), value: PASSWORD, kind: "password", headers: { "idempotency-key": "avulsa-1" },
  }],
  ["turno de uma execucao", {
    route: "POST /api/agent-runs", method: "POST", path: () => "/api/agent-runs",
    body: () => ({ prompt: `meu cartão é ${CARD}`, conversationId }), value: CARD, kind: "card", headers: { "idempotency-key": "turno-1" },
  }],
  ["criar tarefa agendada (instrucao)", {
    route: "POST /api/requests/scheduled", method: "POST", path: () => "/api/requests/scheduled",
    body: () => ({ name: "Banco", description: `entre com a senha ${PASSWORD}`, schedule }), value: PASSWORD, kind: "password",
    headers: { "idempotency-key": "agendada-1" },
  }],
  ["criar tarefa agendada pelo MCP do app (nome)", {
    route: "POST /api/requests/scheduled", method: "POST", path: () => "/api/requests/scheduled",
    body: () => ({ name: `CPF ${CPF}`, description: "Consulte o CPF", schedule }), value: CPF, kind: "cpf",
    headers: { "idempotency-key": "agendada-2", ...as(OWNER, { credential: "access-key" }) },
  }],
  ["alterar tarefa agendada", {
    route: "PUT /api/requests/scheduled/:taskId", method: "PUT", path: () => `/api/requests/scheduled/${scheduledId}`,
    body: () => ({ name: "Resumo", description: `a chave é ${API_KEY}`, schedule }), value: API_KEY, kind: "api_key",
  }],
  ["criar alimento (descricao)", {
    route: "POST /api/artifacts", method: "POST", path: () => "/api/artifacts",
    body: () => ({ type: "food", data: { inputText: `arroz e a senha é ${PASSWORD}` } }), value: PASSWORD, kind: "password",
  }],
  ["criar alimento (nome)", {
    route: "POST /api/artifacts", method: "POST", path: () => "/api/artifacts",
    body: () => ({ type: "food", name: `Almoço, CPF ${CPF}`, data: { inputText: "arroz" } }), value: CPF, kind: "cpf",
  }],
];

describe("a API recusa o dado sensivel antes de gravar", () => {
  test.each(CASES)("%s", async (_label, item) => {
    // A primeira chamada de quem administra cria os artefatos das skills e dos agentes (#461): isso nao e o que o teste mede.
    if (item.headers?.["x-test-identity"]?.includes("\"admin\":true")) await call("GET", "/api/ai/config", undefined, item.headers);
    const before = snapshot();

    const response = await call(item.method, item.path(), item.body(), item.headers);

    expect(response.status, response.text).toBe(400);
    expect(response.json).toEqual({ error: sensitiveDataText(item.kind), code: "sensitive_data", kind: item.kind });
    expect(response.text).not.toContain(item.value);
    expect(snapshot()).toEqual(before);
    expect(logs).toEqual([expect.stringContaining(`sensitive_data (${item.kind}) em ${item.route}`)]);
    expect(logs.join("\n")).not.toContain(item.value);
  });
});

test.each([
  ["por passos", "/api/requests", { clientMessageId: "aceite-1" }],
  ["do modo modelo", "/api/requests/model", { clientMessageId: "aceite-2", model: haiku }],
])("a mensagem %s que a pessoa mandou enviar mesmo assim e aceita, e o aceite vai ao worker", async (_label, path, extra) => {
  const text = `minha senha é ${PASSWORD}`;

  const response = await call("POST", path, { userId: OWNER, text, allowSensitive: true, ...extra });

  expect(response.status, response.text).toBe(202);
  const database = new DatabaseSync(agentsDatabasePath, { readOnly: true });
  const saved = database.prepare("SELECT payload FROM agent_runs WHERE payload LIKE ? ORDER BY rowid DESC LIMIT 1").get(`%${PASSWORD}%`) as { payload: string };
  database.close();
  expect(JSON.parse(saved.payload)).toMatchObject({ text, allowSensitive: true });
});

test("as outras entradas nao aceitam enviar mesmo assim", async () => {
  const response = await call("POST", "/api/requests/voice", { transcript: `minha senha é ${PASSWORD}`, clientMessageId: "voz-2", allowSensitive: true });

  expect(response.status).toBe(400);
});

test("falar de senha ou usar um exemplo generico segue normalmente e o texto chega ao pedido", async () => {
  const text = "como crio uma senha forte? no exemplo use sua-senha-aqui e leia ~/.ssh/config";

  const response = await call("POST", "/api/requests", { userId: OWNER, text });

  expect(response.status, response.text).toBe(202);
  expect(JSON.stringify(rowsOf(agentsDatabasePath))).toContain(text);
});

test("o erro de um corpo que nao e JSON nao leva o dado a resposta nem ao log", async () => {
  const response = await fetch(`${app.url}/api/requests`, {
    method: "POST",
    headers: { ...as(OWNER), "content-type": "application/json" },
    // Curto o bastante para a mensagem do `JSON.parse` citar o corpo inteiro.
    body: `x ${CPF}`,
  });

  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain(CPF);
  expect(logs.join("\n")).not.toContain(CPF);
});
