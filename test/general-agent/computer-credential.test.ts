import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFauxModel } from "@repo/agents/testing";
import { createAuthPublicKeys, jwksFetcher } from "@repo/runtime/auth-run-token";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANONYMOUS_CONTEXT } from "../../apps/auth/src/common/request-context";
import { RecordingAuthLogger } from "../../apps/auth/src/common/logger";
import { type RunningAuth, startAuth } from "../../apps/auth/src/composition-root";
import { getRuntimeEnv } from "../../apps/auth/src/config/env";
import { IssueRunTokenUseCase } from "../../apps/auth/src/features/run-token/usecases/issue-run-token.usecase";
import { type AuthInternalServer, createAuthInternalServer } from "../../apps/auth/src/server/internal-server";
import { createBoxControllerServer } from "../../apps/box-controller/src/server";
import { FakeComputerHost } from "../../apps/box-controller/src/testing/fake-computer-host";
import { createUserBoxDirectory } from "../../apps/worker/src/agents/general-agent/capabilities/box-directory";
import { createRunTokenIssuer } from "../../apps/worker/src/agents/run-token/run-token-issuer";
import { type BoxProcess, callBoxTool, startBox } from "./box-process";
import { openRoleHarness, type RoleHarness, waitFor } from "./harness";

/**
 * O computador e o controlador confiam so no que o auth assina (ADR 0061), de ponta a ponta: o auth de verdade (o banco, a chave
 * de assinatura, o JWKS, a porta interna e o ciclo dos computadores), o controlador de verdade sobre um lugar de mentira, o box de
 * verdade em outro processo, sem o segredo anterior, e o worker com o `coder`.
 */
const PROJECT = "proj-a";
/** Curta para a execucao passar dela no teste; o worker renova a dois tercos. */
const TOKEN_TTL_SECONDS = 6;
/** Mais que o intervalo minimo entre duas buscas das chaves. */
const AFTER_KEY_REFETCH_MS = 5_300;

let auth: RunningAuth;
let internal: AuthInternalServer;
let issuerUrl: string;
let controller: ReturnType<typeof createBoxControllerServer>;
let harness: RoleHarness;
let directory: string;
const computers = new FakeComputerHost();
const boxes: BoxProcess[] = [];

const jwksUrl = () => `${auth.url}/.well-known/jwks.json`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const query = (sql: string, values: unknown[] = []) => auth.core.database.query(sql, values);

async function createPerson(id: string): Promise<void> {
  await query(
    "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,'Pessoa','sem-login','active',strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    [id, `${id}@example.test`],
  );
  await auth.computers?.settle();
}

async function box(owner: string, root?: string): Promise<BoxProcess> {
  const started = await startBox({ owner, authJwksUrl: jwksUrl(), ...(root ? { root } : {}) });
  boxes.push(started);
  return started;
}

/** Um token como o worker o recebe: emitido pela porta interna do auth. */
async function tokenOf(userId: string, destination: "computer" | "app-mcp" = "computer"): Promise<string> {
  const response = await fetch(`${issuerUrl}/internal/run-tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId, runId: "run-direta", projectId: PROJECT, role: "coder", destination }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

const environment = (target: BoxProcess) => ({
  box: { directory: createUserBoxDirectory({ localUrl: target.url }), retryMs: 800 },
  runTokenIssuer: createRunTokenIssuer({ url: issuerUrl }),
});

type Faux = Awaited<ReturnType<typeof createFauxModel>>;
type Context = { messages: { role: string; isError?: boolean; content: { text?: string }[] }[] };
const resultsOf = (context: Context) =>
  context.messages.filter((message) => message.role === "toolResult").map((message) => ({ isError: message.isError === true, text: message.content.map((block) => block.text ?? "").join("\n") }));
const toolTurn = (model: Faux, name: string, args: Record<string, unknown>, id: string) =>
  model.ai.fauxAssistantMessage([model.ai.fauxToolCall(name, args, { id })], { stopReason: "toolUse" });
const coder = { yes: { code: 0.99 } };

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "computer-credential-"));
  // O controlador com outro token que o do auth: so o pedido assinado o faz agir.
  controller = createBoxControllerServer({
    token: "o-token-que-o-auth-nao-tem".padEnd(40, "-"),
    authKeys: createAuthPublicKeys({ fetchJwks: () => jwksFetcher(jwksUrl())(), minRefetchMs: 0 }),
    computers,
    revision: "rev-1",
  });
  const port = await controller.listen();
  auth = await startAuth(
    getRuntimeEnv({
      NODE_ENV: "test",
      AUTH_DATABASE_PATH: join(directory, "auth.sqlite"),
      AUTH_WEB_APP_URL: "https://web.example.test",
      AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
      BOX_CONTROLLER_URL: `http://127.0.0.1:${port}`,
      BOX_CONTROLLER_TOKEN: "t".repeat(40),
    }),
    { port: 0, host: "127.0.0.1" },
  );
  internal = createAuthInternalServer({
    issueRunToken: new IssueRunTokenUseCase(auth.core.database, auth.core.signingKeyService, auth.core.clock, TOKEN_TTL_SECONDS),
    logger: new RecordingAuthLogger(),
  });
  issuerUrl = await internal.listen(0);
  harness = await openRoleHarness();
  await createPerson("ana");
  await createPerson("bia");
}, 60_000);

afterAll(async () => {
  for (const started of boxes.splice(0).reverse()) await started.stop();
  await harness?.close();
  await internal?.close();
  await auth?.close();
  await controller?.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("o computador confia so no que o auth assina (ADR 0061)", () => {
  it("o auth assina cada pedido de computador, e o controlador age por ele", () => {
    expect([...computers.computers.keys()].sort()).toEqual(["ana", "bia"]);
  });

  it("o coder escreve, roda e le no box com o token do auth, e segue depois da validade do primeiro token", async () => {
    const target = await box("ana");
    const model = await createFauxModel();
    let results: ReturnType<typeof resultsOf> = [];
    model.faux.setResponses([
      toolTurn(model, "write", { path: "oi.txt", content: "ola" }, "c1"),
      toolTurn(model, "bash", { command: `sleep ${TOKEN_TTL_SECONDS + 1}; tr a-z A-Z < oi.txt > saida.txt` }, "c2"),
      toolTurn(model, "read", { path: "saida.txt" }, "c3"),
      ((context: Context) => {
        results = resultsOf(context);
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const runId = await harness.enqueue({ userId: "ana", projectId: PROJECT });

    const finished = await harness.settle(runId, harness.options(model, { ...coder, environment: environment(target) }));

    expect(finished.status).toBe("succeeded");
    expect(results.map((result) => result.isError)).toEqual([false, false, false]);
    expect(results[2]?.text).toContain("OLA");
    expect(await readFile(join(target.root, PROJECT, "saida.txt"), "utf8")).toBe("OLA");
    expect((await harness.log(runId)).some((entry) => entry.type === "role.applied")).toBe(false);
  }, 40_000);

  it("duas pessoas e dois boxes: o token de uma e recusado no box da outra", async () => {
    const [ana, bia] = [await box("ana"), await box("bia")];

    expect((await callBoxTool(ana, await tokenOf("ana"), "ls", {})).isError).toBe(false);
    expect((await callBoxTool(bia, await tokenOf("bia"), "ls", {})).isError).toBe(false);
    for (const [target, other] of [[ana, "bia"], [bia, "ana"]] as const) {
      const response = await fetch(`${target.url}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${await tokenOf(other)}` } });
      expect(response.status).toBe(403);
    }
  });

  it("o gateway do app (`/api` e `/mcp`) recusa o token de destino computador", async () => {
    const authorization = `Bearer ${await tokenOf("ana")}`;

    const api = await fetch(`${auth.url}/api/tasks`, { headers: { authorization } });
    const mcp = await fetch(`${auth.url}/mcp`, { method: "POST", headers: { authorization, "content-type": "application/json" }, body: "{}" });

    expect([api.status, mcp.status]).toEqual([401, 401]);
  });

  it("depois de trocar a chave do auth, o box no ar, o que estava pausado e o controlador aceitam a chave nova, com os arquivos", async () => {
    const running = await box("ana");
    const paused = await box("bia");
    expect((await callBoxTool(running, await tokenOf("ana"), "write", { path: "antes.txt", content: "do no ar" })).isError).toBe(false);
    expect((await callBoxTool(paused, await tokenOf("bia"), "write", { path: "antes.txt", content: "do pausado" })).isError).toBe(false);
    // Pausar e apagar o processo; o volume fica.
    await paused.kill();
    const before = await tokenOf("ana");

    const now = new Date();
    await auth.core.signingKeyService.rotate(now, {
      correlationId: "teste",
      actorUserId: null,
      action: "key.rotated",
      targetType: "signing_key",
      targetId: null,
      result: "succeeded",
      reason: null,
      metadata: {},
      context: ANONYMOUS_CONTEXT,
      occurredAt: now,
    });
    const after = await tokenOf("ana");
    expect(after.split(".")[0]).not.toBe(before.split(".")[0]);
    await sleep(AFTER_KEY_REFETCH_MS);
    const woken = await box("bia", paused.root);

    const projectFile = { path: "antes.txt" };
    expect((await callBoxTool(running, await tokenOf("ana"), "read", projectFile)).text).toContain("do no ar");
    expect((await callBoxTool(woken, await tokenOf("bia"), "read", projectFile)).text).toContain("do pausado");
    // O pedido ao controlador assinado com a chave nova tambem vale.
    await auth.computers?.wake("bia");
    await auth.computers?.settle();
    expect(computers.computers.get("bia")?.on).toBe(true);
    await auth.computers?.pause("bia");
    await auth.computers?.settle();
    expect(computers.computers.get("bia")?.on).toBe(false);
  }, 40_000);

  it("suspender a pessoa encerra a execucao que usa o computador, sem nova tentativa, e o computador pausa", async () => {
    await createPerson("caio");
    const target = await box("caio");
    await auth.computers?.wake("caio");
    await auth.computers?.settle();
    expect(computers.computers.get("caio")?.on).toBe(true);
    const pid = join(directory, "pid");
    const model = await createFauxModel();
    let turns = 0;
    model.faux.setResponses(
      [1, 2].map((turn) =>
        (() => {
          turns += 1;
          return toolTurn(model, "bash", { command: `echo $$ > ${pid}; sleep 30` }, `c${turn}`);
        }) as never,
      ),
    );
    const runId = await harness.enqueue({ userId: "caio", projectId: PROJECT });
    const worker = harness.worker(harness.options(model, { ...coder, environment: environment(target) }));

    await worker.tick();
    await waitFor(() => existsSync(pid), 10_000);
    await query("UPDATE users SET status = 'suspended' WHERE id = 'caio'");
    await worker.idle();
    await auth.computers?.settle();

    expect(await harness.store.runs.get(runId)).toMatchObject({ status: "failed", error: expect.stringContaining("a conta desta pessoa não está mais ativa") });
    expect(turns).toBe(1);
    expect(computers.computers.get("caio")?.on).toBe(false);
    // O comando que estava no ar morreu junto.
    const running = Number(readFileSync(pid, "utf8").trim());
    await waitFor(() => {
      try {
        process.kill(running, 0);
        return false;
      } catch {
        return true;
      }
    }, 10_000);
  }, 40_000);
});
