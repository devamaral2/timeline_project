import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { DeployRunSnapshot } from "@repo/contracts";
import type { DeployLogCaps } from "../../../api-core/deploy/deploy-runs";
import { SqliteDeployRuns } from "../deploy/sqlite-deploy-runs";
import { createSqliteTestContext, type SqliteTestContext } from "../testing/sqlite-test-context";

/**
 * Os tetos do log de deploy com numeros pequenos (o teste HTTP prova a fiacao com o teto de verdade): o comeco fica, o
 * ultimo pedaco fica, o meio mais antigo sai, e a soma da execucao respeita o teto dela.
 */

const CAPS: DeployLogCaps = { stepBytes: 100, runBytes: 250, headBytes: 20, floorBytes: 40 };
const AT = new Date("2026-12-04T13:00:00.000Z");

const step = (id: string) => ({ id, name: id, state: "running" as const, light: false, startedAt: null, finishedAt: null, note: null, logBytes: 0 });
const snapshot = (...ids: string[]): DeployRunSnapshot => ({
  commit: "abc", message: "m", trigger: "manual", startedAt: AT.toISOString(), finishedAt: null, status: "running", conclusion: null,
  sessions: [{ id: "s", title: "S", steps: ids.map(step) }],
});

describe("os tetos de log do deploy", () => {
  let ctx: SqliteTestContext;
  let runs: SqliteDeployRuns;

  beforeEach(async () => {
    if (!ctx) {
      ctx = await createSqliteTestContext();
      runs = new SqliteDeployRuns(ctx.db, CAPS);
    } else await ctx.reset();
  }, 30000);

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  const start = (...steps: string[]) => runs.report({ userId: "u", runId: "r", snapshot: snapshot(...steps), taskName: "Deploy" });
  const put = async (stepId: string, offset: number, text: string, bytes = text.length) => {
    const result = await runs.appendLog({ userId: "u", runId: "r", stepId, offset, bytes, text, receivedAt: AT });
    expect(result.outcome).toBe("appended");
  };
  const stored = async (stepId: string) => {
    const rows = await ctx.query<{ disk_offset: number; text: string }>(
      "SELECT disk_offset, text FROM deploy_log_chunks WHERE step_id = $1 ORDER BY disk_offset", [stepId]);
    return rows.rows.map((row) => [row.disk_offset, row.text]);
  };
  const cutOf = async (stepId: string) =>
    (await ctx.query<{ cut: number }>("SELECT cut FROM deploy_step_logs WHERE step_id = $1", [stepId])).rows[0]?.cut;

  test("abaixo do teto nada é apagado nem marcado", async () => {
    await start("unit");
    await put("unit", 0, "a".repeat(30));
    await put("unit", 30, "b".repeat(30));

    expect((await stored("unit")).map(([offset]) => offset)).toEqual([0, 30]);
    expect(await cutOf("unit")).toBe(0);
  });

  test("passando o teto da etapa guarda o começo e o último pedaço, apaga o meio mais antigo e marca o corte", async () => {
    await start("unit");
    let offset = 0;
    for (const letter of "abcdefgh") {
      await put("unit", offset, letter.repeat(30));
      offset += 30;
    }

    // headBytes = 20: so o primeiro pedaco (30) e o comeco, e ele nunca sai. Teto 100: cabem o comeco e dois pedacos.
    const kept = await stored("unit");
    expect(kept.map(([start]) => start)).toEqual([0, 180, 210]);
    expect(kept.map(([, text]) => (text as string)[0])).toEqual(["a", "g", "h"]);
    expect(await cutOf("unit")).toBe(1);
  });

  test("o deslocamento continua contando o arquivo inteiro depois do corte", async () => {
    await start("unit");
    let offset = 0;
    for (let index = 0; index < 8; index++) {
      await put("unit", offset, "x".repeat(30));
      offset += 30;
    }

    expect(await runs.appendLog({ userId: "u", runId: "r", stepId: "unit", offset: 240, bytes: 5, text: "fim", receivedAt: AT }))
      .toEqual({ outcome: "appended", size: 245 });
    expect(await runs.appendLog({ userId: "u", runId: "r", stepId: "unit", offset: 100, bytes: 5, text: "x", receivedAt: AT }))
      .toEqual({ outcome: "duplicate", size: 245 });
  });

  test("o pedaço maior que o teto continua guardado inteiro: o último pedaço nunca sai", async () => {
    await start("unit");
    await put("unit", 0, "a".repeat(30));
    await put("unit", 30, "b".repeat(150));

    expect((await stored("unit")).map(([offset]) => offset)).toEqual([0, 30]);
  });

  test("a execução respeita o teto dela: a etapa que chega depois guarda só o que sobrou", async () => {
    await start("a", "b", "c");
    for (const id of ["a", "b"]) {
      let offset = 0;
      for (let index = 0; index < 6; index++) {
        await put(id, offset, "x".repeat(30));
        offset += 30;
      }
    }
    let offset = 0;
    for (let index = 0; index < 6; index++) {
      await put("c", offset, "y".repeat(30));
      offset += 30;
    }

    const sum = async (id: string) => (await stored(id)).reduce((total, [, text]) => total + (text as string).length, 0);
    // a e b ficam no teto da etapa (ate 100: comeco 30 + dois pedacos = 90); c, com 250 - 180 = 70 livres, guarda o comeco (30) e o ultimo pedaco (30).
    expect([await sum("a"), await sum("b")]).toEqual([90, 90]);
    expect(await sum("c")).toBe(60);
    expect(await cutOf("c")).toBe(1);
  });

  test("a leitura não devolve pedaço além do nextOffset, mesmo com um anexo entre a leitura do tamanho e a dos pedaços", async () => {
    const created = await start("unit");
    await put("unit", 0, "aaaa");
    // Um anexo cai logo depois que a leitura lê o tamanho recebido (o escritor e o leitor sao conexoes diferentes).
    let appended = false;
    const racing = new Proxy(ctx.db, {
      get(target, property) {
        if (property !== "get") return Reflect.get(target, property, target);
        return async (...args: Parameters<typeof target.get>) => {
          const row = await target.get(...args);
          if (!appended && typeof row === "object" && row !== null && "received" in row) {
            appended = true;
            await put("unit", 4, "bbbb");
          }
          return row;
        };
      },
    });

    const read = await new SqliteDeployRuns(racing, CAPS).readLog({ taskId: created.taskId, stepId: "unit", offset: 0 });

    expect(appended).toBe(true);
    const log = read?.log;
    // O cliente continua de `nextOffset`: o que veio tem de terminar ali, senao o pedaco chega duas vezes.
    expect(log?.chunks.map((chunk) => chunk.text).join("")).toBe("aaaa");
    expect(log?.nextOffset).toBe(4);
    expect((await runs.readLog({ taskId: created.taskId, stepId: "unit", offset: 4 }))?.log?.chunks.map((chunk) => chunk.text)).toEqual(["bbbb"]);
  });

  test("o log some junto com a execução", async () => {
    await start("unit");
    await put("unit", 0, "abc");

    await ctx.database.handle.exec("PRAGMA foreign_keys = ON");
    await ctx.query("DELETE FROM tasks");

    expect((await ctx.query("SELECT 1 FROM deploy_log_chunks")).rows).toHaveLength(0);
    expect((await ctx.query("SELECT 1 FROM deploy_step_logs")).rows).toHaveLength(0);
  });
});
