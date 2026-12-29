import { randomUUID } from "node:crypto";
import type { MachineFolderAnswer, MachineOrder } from "@repo/contracts";
import { machineFoldersSchema, machineOrderSchema, openedMachineFolderSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_WAITING_FOLDER_REQUESTS } from "../features/machines/machine-folder-requests";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/**
 * As pastas do computador vistas e abertas de longe (ADR 0102) pela API de verdade: o pedido sai pelo long poll do app, a resposta
 * volta a quem espera, e nenhum caminho fica no banco. O app e simulado pelas rotas que ele chama.
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let now = new Date("2026-12-27T12:00:00.000Z");
const WAIT_MS = 1000;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { clock: () => now, machineOrders: { waitMs: 400, recheckMs: 40 }, machineFoldersWaitMs: WAIT_MS });
}, 180_000);
beforeEach(async () => {
  await ctx.reset();
  now = new Date("2026-12-27T12:00:00.000Z");
});
afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

interface Reply { status: number; json: any }
async function call(method: string, path: string, { userId = "ana", body }: { userId?: string; body?: unknown } = {}): Promise<Reply> {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(userId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const MACHINE = "00000000-0000-4000-8000-000000000001";
const base = `/api/ai/machines/${MACHINE}`;
const report = (userId = "ana") =>
  call("PUT", base, { userId, body: { name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], models: [], handledRequestId: 0 } });
async function poll(userId = "ana"): Promise<MachineOrder[]> {
  const text = await (await fetch(`${app.url}${base}/orders`, { headers: as(userId) })).text();
  return text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => machineOrderSchema.parse(JSON.parse(line.slice(6))));
}
const reply = (id: number | string, body: unknown, userId = "ana") => call("POST", `${base}/folders/${id}/answer`, { userId, body });
const folders = (entries: { name: string; repository?: boolean; projectId?: string | null }[] = [], own: Partial<Extract<MachineFolderAnswer, { result: "folders" }>> = {}): MachineFolderAnswer => ({
  result: "folders", repository: false, projectId: null, truncated: false, ...own,
  folders: entries.map((entry) => ({ repository: false, projectId: null, ...entry })),
});

/** O app do computador: atende as ordens de pasta, uma a uma, com o que `answers` disser, e devolve as que viu. */
async function computer(answers: ((order: MachineOrder) => unknown)[]): Promise<MachineOrder[]> {
  const seen: MachineOrder[] = [];
  for (const answer of answers) {
    let order: MachineOrder | undefined;
    for (let tries = 0; !order && tries < 5; tries += 1) order = (await poll())[0];
    if (!order) throw new Error("nenhuma ordem chegou ao computador");
    seen.push(order);
    expect((await reply(order.id, answer(order))).status).toBe(204);
  }
  return seen;
}
const list = (path: string, userId = "ana") => call("POST", `${base}/folders`, { userId, body: { path } });
const open = (body: Record<string, unknown>, userId = "ana") => call("POST", `${base}/folders/open`, { userId, body });

describe("ler as pastas", () => {
  it("leva o caminho ao computador e devolve as pastas com o projeto ligado a cada uma", async () => {
    await report();
    const project = (await call("POST", "/api/projects", { body: { name: "braid" } })).json;

    const [answer, orders] = await Promise.all([
      list("projetos"),
      computer([() => folders([{ name: "braid", repository: true, projectId: project.id }, { name: "fotos" }, { name: "velho", projectId: "de-outra-pessoa" }])]),
    ]);

    expect(orders).toEqual([{ id: expect.any(String), kind: "folders", path: "projetos" }]);
    expect(answer.status).toBe(200);
    expect(machineFoldersSchema.parse(answer.json)).toMatchObject({
      path: "projetos", repository: false, project: null, truncated: false,
      folders: [{ name: "braid", repository: true, project: { id: project.id, name: "braid" } }, { name: "fotos", project: null }, { name: "velho", project: null }],
    });
  });

  it("um caminho fora da pasta pessoal, oculto ou com campo a mais nem chega ao computador", async () => {
    await report();
    for (const path of ["/etc", "../outra", "projetos/../..", ".ssh", "~"]) expect((await list(path)).status).toBe(400);
    expect((await call("POST", `${base}/folders`, { body: { path: "", all: true } })).status).toBe(400);
    expect(await poll()).toEqual([]);
  });

  it("recusa a resposta do app que traz um caminho, e o pedido segue esperando a certa", async () => {
    await report();
    const asked = list("");
    const [order] = await poll();
    expect((await reply(order!.id, folders([{ name: "/home/ana/x" }]))).status).toBe(400);
    expect((await reply(order!.id, { result: "linked" })).status).toBe(404);
    expect((await reply(order!.id, folders([{ name: "x" }]))).status).toBe(204);
    expect((await asked).json.folders).toHaveLength(1);
  });

  it("diz por que nao deu: desligado, sem resposta, pasta que sumiu e pedidos demais", async () => {
    await report();
    expect((await list("")).json).toMatchObject({ code: "machine_no_answer" });
    expect(await poll()).toEqual([]);

    const [gone] = await Promise.all([list("sumiu"), computer([() => ({ result: "refused", reason: "folder_not_found" })])]);
    expect(gone).toMatchObject({ status: 409, json: { code: "folder_not_found" } });

    const many = await Promise.all(Array.from({ length: MAX_WAITING_FOLDER_REQUESTS + 1 }, () => list("")));
    expect(many.map(({ json }) => json.code).sort()).toEqual(["folders_busy", ...Array(MAX_WAITING_FOLDER_REQUESTS).fill("machine_no_answer")]);

    now = new Date("2026-12-27T12:10:00.000Z");
    expect((await list("")).json).toMatchObject({ code: "machine_offline" });
  });

  it("outra pessoa nao le, nao ve o pedido e nao responde por ela, mesmo com um computador de mesmo id", async () => {
    await report();
    expect((await list("", "bia")).status).toBe(404);
    await report("bia");
    const asked = list("");
    const [order] = await poll();
    expect(await poll("bia")).toEqual([]);
    expect((await reply(order!.id, folders([{ name: "falsa" }]), "bia")).status).toBe(404);
    expect((await reply(order!.id, folders([{ name: "certa" }]))).status).toBe(204);
    expect((await asked).json.folders[0].name).toBe("certa");
    expect((await reply(randomUUID(), folders())).status).toBe(404);
  });
});

describe("ligar um projeto a uma pasta", () => {
  const newProject = async (name = "Braid", userId = "ana") => (await call("POST", "/api/projects", { userId, body: { name } })).json as { id: string };
  const computersOf = async (projectId: string) => (await call("GET", `/api/projects/${projectId}`)).json.computers;

  it("manda ligar a pasta, mostra o computador no projeto e nao grava o caminho em lugar nenhum", async () => {
    await report();
    const { id: projectId } = await newProject();
    expect(await computersOf(projectId)).toEqual([]);

    const [opened, orders] = await Promise.all([open({ path: "projetos/pasta-secreta", projectId }), computer([() => ({ result: "linked" })])]);

    expect(openedMachineFolderSchema.parse(opened.json).project).toMatchObject({ id: projectId, name: "Braid" });
    expect(orders).toEqual([{ id: expect.any(String), kind: "link_folder", path: "projetos/pasta-secreta", projectId, replace: false }]);
    expect(await computersOf(projectId)).toEqual([{ id: MACHINE, name: "mesa-linux" }]);
    const tables = (await ctx.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).rows;
    for (const { name } of tables) expect(JSON.stringify((await ctx.query(`SELECT * FROM "${name}"`)).rows)).not.toContain("pasta-secreta");
  });

  it("o projeto que ja tem outra pasta ali so troca com o sim da pessoa", async () => {
    await report();
    const { id: projectId } = await newProject();
    const [refused] = await Promise.all([open({ path: "braid", projectId }), computer([() => ({ result: "refused", reason: "project_has_folder" })])]);
    expect(refused).toMatchObject({ status: 409, json: { code: "project_has_folder" } });
    expect(await computersOf(projectId)).toEqual([]);
    const [, orders] = await Promise.all([open({ path: "braid", projectId, replace: true }), computer([() => ({ result: "linked" })])]);
    expect(orders[0]).toMatchObject({ kind: "link_folder", replace: true });
  });

  it("o projeto de outra pessoa, ou que nao existe, e a pasta pessoal inteira nem chegam ao computador", async () => {
    await report();
    const { id: projectId } = await newProject();
    const { id: hers } = await newProject("dela", "bia");
    expect((await open({ path: "x", projectId: hers })).status).toBe(404);
    expect((await open({ path: "x", projectId: "nao-existe" })).status).toBe(404);
    expect((await open({ path: "", projectId })).status).toBe(400);
    expect((await open({ path: "x", projectId, name: "outro" })).status).toBe(400);
    expect(await poll()).toEqual([]);
  });

  it("o relato do app e quem diz que projetos tem pasta ali: o que ele nao conta mais sai, e sem a lista fica como estava", async () => {
    const { id: projectId } = await newProject();
    const told = (linkedProjectIds?: string[]) =>
      call("PUT", base, { body: { name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], models: [], handledRequestId: 0, linkedProjectIds } });
    expect((await told([projectId, "de-outra-pessoa"])).status).toBe(200);
    expect(await computersOf(projectId)).toEqual([{ id: MACHINE, name: "mesa-linux" }]);
    await told();
    expect(await computersOf(projectId)).toHaveLength(1);
    await told([]);
    expect(await computersOf(projectId)).toEqual([]);
  });
});
