import type { MachineDto, MachinesDto } from "@repo/contracts";
import { MACHINE_OFFLINE_AFTER_SECONDS, MAX_MACHINES } from "@repo/contracts";
import { machineDtoSchema, machinesSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/** O registro de computadores (spec #501, ticket #526) pela API de verdade, sobre o `app.db` migrado. */

let ctx: SqliteTestContext;
let app: ApiTestApp;
/** O relogio da API: cada teste o move para provar "visto ha" e "desligado". */
let now = new Date("2026-12-24T12:00:00.000Z");

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { clock: () => now });
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
  now = new Date("2026-12-24T12:00:00.000Z");
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

async function call(method: string, path: string, { userId = "ana", body, headers, raw }: { userId?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {}) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...(headers ?? as(userId)), ...(body === undefined && raw === undefined ? {} : { "content-type": "application/json" }) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const report = (overrides: Record<string, unknown> = {}) => ({
  name: "mesa-linux",
  system: "linux",
  appVersion: "0.4.2",
  programs: [
    { program: "claude", state: "ready", version: "2.1.88" },
    { program: "opencode", state: "missing", version: null },
  ],
  ...overrides,
});
const put = (n: number, body: unknown = report(), userId = "ana") => call("PUT", `/api/ai/machines/${id(n)}`, { userId, body });
const list = async (userId = "ana") => (await call("GET", "/api/ai/machines", { userId })).json as MachinesDto;

describe("o relato", () => {
  it("guarda a maquina e a devolve como o contrato diz, ligada e com o ultimo sinal", async () => {
    const reply = await put(1);

    expect(reply.status).toBe(200);
    expect(machineDtoSchema.parse(reply.json.machine)).toEqual({ id: id(1), ...report(), online: true, lastSeenAt: "2026-12-24T12:00:00.000Z" });
    expect(machinesSchema.parse(await list())).toEqual({ machines: [reply.json.machine] });
  });

  it("repetir o relato nao duplica e leva o sinal adiante", async () => {
    await put(1);
    now = new Date("2026-12-24T12:01:00.000Z");
    await put(1, report({ appVersion: "0.5.0" }));

    const { machines } = await list();
    expect(machines).toHaveLength(1);
    expect(machines[0]).toMatchObject({ appVersion: "0.5.0", lastSeenAt: "2026-12-24T12:01:00.000Z" });
  });

  it("sem sinal pelo tempo definido a lista a mostra desligada, com quando foi vista", async () => {
    await put(1);

    now = new Date(Date.parse("2026-12-24T12:00:00.000Z") + MACHINE_OFFLINE_AFTER_SECONDS * 1000);
    expect((await list()).machines[0]).toMatchObject({ online: true });
    now = new Date(now.getTime() + 1000);
    expect((await list()).machines[0]).toMatchObject({ online: false, lastSeenAt: "2026-12-24T12:00:00.000Z" });
  });

  it("recusa campo a mais, em qualquer nivel, sem repetir o que veio", async () => {
    for (const extra of [{ token: "segredo-do-app-123" }, { email: "ana@exemplo.com" }, { plan: "max" }, { path: "/home/ana/.claude" }, { user: "ana" }]) {
      const reply = await put(1, { ...report(), ...extra });
      expect(reply.status).toBe(400);
      expect(JSON.stringify(reply.json)).not.toMatch(/segredo-do-app|exemplo|home\/ana/);
    }
    const inner = await put(1, report({ programs: [{ program: "claude", state: "ready", version: "2.1.88", account: "ana@exemplo.com" }] }));
    expect(inner.status).toBe(400);
    expect((await list()).machines).toEqual([]);
  });

  it("recusa nome com cara de caminho ou de e-mail, versao com texto e programa que o app nao conhece", async () => {
    for (const bad of [
      report({ name: "/home/ana" }),
      report({ name: "ana@exemplo.com" }),
      report({ name: "C:\\Users\\ana" }),
      report({ appVersion: "/opt/candeia/bin" }),
      report({ programs: [{ program: "claude", state: "ready", version: "2.1.88 (Claude Code)" }] }),
      report({ programs: [{ program: "gemini", state: "ready", version: "1.0.0" }] }),
      report({ programs: [{ program: "codex", state: "missing", version: "1.0.0" }] }),
      report({ system: "Linux 6.8" }),
      report({ name: "x".repeat(5000) }),
    ]) {
      expect((await put(1, bad)).status).toBe(400);
    }
    expect((await call("PUT", "/api/ai/machines/nao-e-uuid", { body: report() })).status).toBe(400);
    expect((await call("PUT", `/api/ai/machines/${id(1)}`, { raw: "{" })).status).toBe(400);
    expect((await list()).machines).toEqual([]);
  });

  it("a pessoa tem um limite de computadores: o novo alem dele e recusado, e o que ja esta segue relatando", async () => {
    for (let n = 1; n <= MAX_MACHINES; n += 1) expect((await put(n)).status).toBe(200);

    const refused = await put(99);
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ code: "machine_limit_reached" });
    expect((await put(2, report({ appVersion: "0.9.0" }))).status).toBe(200);
    expect((await put(99, report(), "bruno")).status).toBe(200);
    expect((await list()).machines).toHaveLength(MAX_MACHINES);
  });
});

describe("quem ve e quem remove", () => {
  it("cada pessoa ve so os seus, mesmo com o mesmo id", async () => {
    await put(1, report({ name: "da-ana" }));
    await put(1, report({ name: "do-bruno" }), "bruno");

    expect((await list()).machines.map((machine: MachineDto) => machine.name)).toEqual(["da-ana"]);
    expect((await list("bruno")).machines.map((machine: MachineDto) => machine.name)).toEqual(["do-bruno"]);
    expect((await list("carla")).machines).toEqual([]);
  });

  it("so a dona remove: para outra pessoa e 404, como se nao existisse, e nada muda", async () => {
    await put(1);

    expect((await call("DELETE", `/api/ai/machines/${id(1)}`, { userId: "bruno" })).status).toBe(404);
    expect((await list()).machines).toHaveLength(1);

    expect((await call("DELETE", `/api/ai/machines/${id(1)}`)).status).toBe(204);
    expect((await list()).machines).toEqual([]);
    expect((await call("DELETE", `/api/ai/machines/${id(1)}`)).status).toBe(404);
  });

  it("o computador removido que volta a relatar reaparece na lista", async () => {
    await put(1);
    await call("DELETE", `/api/ai/machines/${id(1)}`);

    await put(1);

    expect((await list()).machines.map((machine: MachineDto) => machine.id)).toEqual([id(1)]);
  });

  it("a chave de acesso, o token por execucao e sem sessao nao chegam", async () => {
    expect((await call("GET", "/api/ai/machines", { headers: {} })).status).toBe(401);
    for (const credential of ["access-key", "run-token"] as const) {
      expect((await call("GET", "/api/ai/machines", { headers: as("ana", { credential }) })).status).toBe(403);
      expect((await call("PUT", `/api/ai/machines/${id(1)}`, { headers: as("ana", { credential }), body: report() })).status).toBe(403);
      expect((await call("DELETE", `/api/ai/machines/${id(1)}`, { headers: as("ana", { credential }) })).status).toBe(403);
    }
  });

  it("o banco guarda so o que o contrato nomeia", async () => {
    await put(1);

    const [row] = (await ctx.query<{ programs: string; name: string }>("SELECT name, programs FROM machines WHERE user_id = 'ana'")).rows;
    expect(JSON.parse(row?.programs ?? "[]")).toEqual(report().programs);
    expect(Object.keys((await ctx.query("SELECT * FROM machines")).rows[0] ?? {}).sort()).toEqual(
      ["app_version", "created_at", "id", "last_seen_at", "name", "programs", "system", "user_id"],
    );
    await ctx.database.execute(sql`SELECT 1`);
  });
});
