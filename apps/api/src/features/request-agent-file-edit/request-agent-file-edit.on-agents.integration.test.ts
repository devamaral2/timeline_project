import { AgentFileInputError, AgentFileNotFoundError } from "@repo/agent-files";
import { requestSchema } from "@repo/contracts/schemas";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GATEWAY_KEY, KNOWN_FILE, StandaloneCreationKit, asUser } from "../../api-core/requests/testing/standalone-creation-kit";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { requestAgentFileEditAgentsRoute } from "./request-agent-file-edit.on-agents";
import { requestAgentFileEditOperation } from "./request-agent-file-edit.route";

/** `POST /api/ai/config/edit-request` sobre o agents.db: o dono, o corpo e a resposta (o pedido inteiro) da rota antiga; a execucao agent-file-edit no lugar do Hermes. */
let kit: StandaloneCreationKit;
const OWNER = "owner-1";
const BODY = { path: KNOWN_FILE, request: "seja mais curto", clientMessageId: "edit-1" };

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [requestAgentFileEditAgentsRoute(kitFiles(), kit.starts)], { authInternalServiceKey: GATEWAY_KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

const kitFiles = () => ({
  read: (path: string) => {
    if (path.includes("..")) throw new AgentFileInputError("path outside the folder");
    if (!kit.files.has(path)) throw new AgentFileNotFoundError(path);
    return { path, text: "# x", hash: "h", mtimeMs: 0 } as never;
  },
});

const post = (app: ReturnType<typeof setup>, user: string, payload: unknown) =>
  app.inject({ method: "POST", url: "/api/ai/config/edit-request", headers: asUser(user), payload: payload as string });

beforeEach(() => {
  kit = new StandaloneCreationKit();
  vi.stubEnv("AGENT_CONFIG_OWNER_USER_ID", OWNER);
});
afterEach(() => {
  vi.unstubAllEnvs();
  kit.close();
});

test("a operacao e a da rota antiga: o documento da API nao muda", () => {
  const { method, path, status, authentication } = requestAgentFileEditAgentsRoute(kitFiles(), kit.starts);
  expect({ method, path, status, authentication }).toEqual(requestAgentFileEditOperation);
});

test("o dono abre o pedido: 202 com o pedido inteiro (RequestDto), e a execucao agent-file-edit espera o worker, mesmo com a AI_AUTOMATION desligada", async () => {
  vi.stubEnv("AI_AUTOMATION", "off");
  const app = setup();

  const response = await post(app, OWNER, BODY);

  expect(response.statusCode).toBe(202);
  expect(requestSchema.safeParse(response.json()).success).toBe(true);
  expect(response.json()).toMatchObject({ kind: "request", route: "steps", status: "queued", text: BODY.request });
  expect(await kit.store.runs.get(response.json().id)).toMatchObject({ kind: "agent-file-edit", userId: OWNER, status: "queued", payload: { path: KNOWN_FILE, request: BODY.request } });
  await app.close();
});

test("reenviar o clientMessageId devolve o pedido ja aceito, sem uma segunda execucao", async () => {
  const app = setup();

  const first = await post(app, OWNER, BODY);
  const retry = await post(app, OWNER, BODY);

  expect(retry.json().id).toBe(first.json().id);
  expect(await kit.store.runs.list(OWNER, {})).toHaveLength(1);
  await app.close();
});

test("quem nao e o dono recebe 403 antes de qualquer leitura; sem a variavel do dono ninguem altera", async () => {
  const app = setup();

  expect((await post(app, "someone-else", BODY)).statusCode).toBe(403);
  vi.stubEnv("AGENT_CONFIG_OWNER_USER_ID", "");
  expect((await post(app, OWNER, BODY)).statusCode).toBe(403);
  expect(await kit.store.runs.list(OWNER, {})).toHaveLength(0);
  await app.close();
});

test("arquivo que nao existe e 404, caminho recusado e 400, corpo invalido e 400; nada entra", async () => {
  const app = setup();

  expect((await post(app, OWNER, { ...BODY, path: "hermes/skills/b/SKILL.md" })).statusCode).toBe(404);
  expect((await post(app, OWNER, { ...BODY, path: "../etc/passwd" })).statusCode).toBe(400);
  for (const payload of [
    { ...BODY, request: "   " },
    { ...BODY, request: "x".repeat(4001) },
    { ...BODY, clientMessageId: "id com espaco" },
    { path: KNOWN_FILE, clientMessageId: "edit-1" },
    {},
  ]) {
    expect((await post(app, OWNER, payload)).statusCode, JSON.stringify(payload)).toBe(400);
  }
  expect(await kit.store.runs.list(OWNER, {})).toHaveLength(0);
  await app.close();
});
