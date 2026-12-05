import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { DeployRunSnapshot, DeployStep } from "@repo/contracts";
import {
  DEPLOY_LOG_RETENTION_MS,
  DEPLOY_STALE_AFTER_MS,
  SweepDeployRunsUseCase,
} from "../../../api-core/deploy/deploy-lifecycle";
import { SqliteDeployRuns } from "../deploy/sqlite-deploy-runs";
import { createSqliteTestContext, type SqliteTestContext } from "../testing/sqlite-test-context";

/**
 * Os dois prazos da tarefa de deploy (spec #249, ticket #255), com SQLite de verdade e o relogio injetado no caso de
 * uso: a execucao `running` sem relato por 10 minutos vira `interrupted`, e 30 dias depois do fim o texto dos logs sai.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const step = (id: string, state: DeployStep["state"], extra: Partial<DeployStep> = {}): DeployStep => ({
  id, name: id, state, light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0, ...extra,
});

const running = (): DeployRunSnapshot => ({
  commit: "abc", message: "m", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z", finishedAt: null, status: "running", conclusion: null,
  sessions: [
    {
      id: "checks", title: "Verificacoes",
      steps: [
        step("lint", "passed", { finishedAt: "2026-12-04T13:00:40.000Z", logBytes: 5 }),
        step("unit", "running", { logBytes: 999 }),
        step("typecheck", "running"),
      ],
    },
    { id: "publish", title: "Publicacao", steps: [step("deploy", "pending", { startedAt: null }), step("mobile", "skipped", { startedAt: null, note: "nada mudou" })] },
  ],
});

const completed = (finishedAt: string): DeployRunSnapshot => {
  const base = running();
  return {
    ...base, status: "completed", finishedAt, conclusion: "ok",
    sessions: base.sessions.map((session) => ({
      ...session,
      steps: session.steps.map((each) => ({ ...each, state: each.state === "running" ? "passed" : each.state, logBytes: each.id === "unit" ? 4 : each.id === "lint" ? 5 : 0 })),
    })),
  };
};

describe("o ciclo de vida da tarefa de deploy", () => {
  let ctx: SqliteTestContext;
  let runs: SqliteDeployRuns;
  let now = new Date();
  const sweep = () => new SweepDeployRunsUseCase(runs, () => now).execute();

  beforeEach(async () => {
    if (!ctx) {
      ctx = await createSqliteTestContext();
      runs = new SqliteDeployRuns(ctx.db);
    } else await ctx.reset();
    now = new Date();
  }, 30000);

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  const start = (runId: string, snapshot: DeployRunSnapshot = running()) => runs.report({ userId: "u", runId, snapshot, taskName: `Deploy ${runId}` });
  const put = (runId: string, stepId: string, offset: number, text: string, bytes = text.length) =>
    runs.appendLog({ userId: "u", runId, stepId, offset, bytes, text, receivedAt: new Date() });
  const taskRow = async (taskId: string) =>
    (await ctx.query<{ status: string; finished_at: string | null; situation: string | null }>("SELECT status, finished_at, situation FROM tasks WHERE id = $1", [taskId])).rows[0];
  const stored = async (taskId: string) => (await runs.ofTask(taskId))?.snapshot as DeployRunSnapshot;
  const stepOf = (snapshot: DeployRunSnapshot, id: string) => snapshot.sessions.flatMap((session) => session.steps).find((each) => each.id === id) as DeployStep;
  const reportedAt = async (runId: string) =>
    new Date((await ctx.query<{ updated_at: string }>("SELECT updated_at FROM deploy_runs WHERE run_id = $1", [runId])).rows[0]?.updated_at as string);

  describe("execucao parada vira interrompida", () => {
    test("sem relato por 10 minutos a tarefa passa a interrompida, com fim e sem situacao", async () => {
      const { taskId } = await start("r1");
      now = new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE);

      const result = await sweep();

      expect(result.interrupted).toBe(1);
      const task = await taskRow(taskId);
      expect(task.status).toBe("interrupted");
      expect(task.finished_at).not.toBeNull();
      expect(task.situation).toBeNull();
    });

    test("antes dos 10 minutos nada muda", async () => {
      const { taskId } = await start("r1");

      now = new Date(Date.now() + DEPLOY_STALE_AFTER_MS - MINUTE);
      expect((await sweep()).interrupted).toBe(0);
      expect((await taskRow(taskId)).status).toBe("running");
      expect((await stored(taskId)).status).toBe("running");
    });

    test("o batimento, o instantaneo e o pedaco de log contam como relato", async () => {
      const first = await start("r1");
      const second = await start("r2");
      const third = await start("r3");
      const before = await reportedAt("r1");
      await new Promise((resolve) => setTimeout(resolve, 20));
      await start("r1");
      await put("r2", "unit", 0, "abc");
      // `r3` fica quieta; as outras duas relataram depois dela.
      expect((await reportedAt("r1")).getTime()).toBeGreaterThan(before.getTime());
      expect((await reportedAt("r2")).getTime()).toBeGreaterThan((await reportedAt("r3")).getTime());

      // O corte e a hora do ultimo relato da `r3` mais 10 minutos: so ela esta no limite.
      now = new Date((await reportedAt("r3")).getTime() + DEPLOY_STALE_AFTER_MS);
      await sweep();

      expect((await taskRow(third.taskId)).status).toBe("interrupted");
      expect((await taskRow(first.taskId)).status).toBe("running");
      expect((await taskRow(second.taskId)).status).toBe("running");
    });

    test("reescreve o instantaneo guardado: interrompido, com fim, etapas que rodavam paradas e as que nao rodaram como estavam", async () => {
      const { taskId } = await start("r1");
      await put("r1", "unit", 0, "abcde", 7); // o arquivo tem 7 bytes; o instantaneo declarava 999
      now = new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE);

      await sweep();

      const snapshot = await stored(taskId);
      expect(snapshot.status).toBe("interrupted");
      expect(snapshot.finishedAt).not.toBeNull();
      expect(new Date(snapshot.finishedAt as string).getTime()).toBeLessThanOrEqual(now.getTime());
      expect(snapshot.conclusion).toEqual(expect.any(String));
      expect(stepOf(snapshot, "unit").state).toBe("stopped");
      expect(stepOf(snapshot, "typecheck").state).toBe("stopped");
      expect(stepOf(snapshot, "unit").finishedAt).toBe(snapshot.finishedAt);
      expect(stepOf(snapshot, "lint")).toEqual(step("lint", "passed", { finishedAt: "2026-12-04T13:00:40.000Z", logBytes: 0 }));
      expect(stepOf(snapshot, "deploy").state).toBe("pending");
      expect(stepOf(snapshot, "deploy").finishedAt).toBeNull();
      expect(stepOf(snapshot, "mobile")).toEqual(step("mobile", "skipped", { startedAt: null, note: "nada mudou" }));
    });

    test("o logBytes de cada etapa passa a ser o tamanho de log que a API recebeu: a tela para de reler", async () => {
      const { taskId } = await start("r1");
      await put("r1", "unit", 0, "abcde", 7);
      now = new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE);

      await sweep();

      const snapshot = await stored(taskId);
      expect(stepOf(snapshot, "unit").logBytes).toBe(7);
      expect(stepOf(snapshot, "lint").logBytes).toBe(0); // declarava 5, mas nada chegou
      expect(stepOf(snapshot, "typecheck").logBytes).toBe(0);
    });

    test("a execucao ja terminada nao e tocada, e a interrompida nao e interrompida de novo", async () => {
      const done = await start("done");
      await put("done", "unit", 0, "abcd", 4);
      await put("done", "lint", 0, "abcde", 5);
      await start("done", completed("2026-12-04T13:09:00.000Z"));
      const stale = await start("stale");
      now = new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE);

      expect((await sweep()).interrupted).toBe(1);
      expect((await taskRow(done.taskId)).status).toBe("completed");
      expect((await stored(done.taskId)).status).toBe("completed");
      expect((await taskRow(stale.taskId)).status).toBe("interrupted");

      expect((await sweep()).interrupted).toBe(0);
    });
  });

  describe("o texto dos logs some 30 dias depois do fim", () => {
    const FINISHED = "2026-12-04T13:09:00.000Z";
    const finishedAt = new Date(FINISHED);

    const finished = async (runId: string) => {
      const created = await start(runId);
      await put(runId, "unit", 0, "abcd", 4);
      await put(runId, "lint", 0, "abcde", 5);
      await start(runId, completed(FINISHED));
      return created.taskId;
    };
    const chunksOf = async (runId: string) => (await ctx.query("SELECT 1 FROM deploy_log_chunks WHERE run_id = $1", [runId])).rowCount;
    const read = (taskId: string, stepId: string, offset = 0) => runs.readLog({ taskId, stepId, offset });

    test("antes dos 30 dias o texto continua, e a leitura nao diz removido", async () => {
      const taskId = await finished("r1");
      now = new Date(finishedAt.getTime() + DEPLOY_LOG_RETENTION_MS - MINUTE);

      expect((await sweep()).logsRemoved).toBe(0);

      expect(await chunksOf("r1")).toBe(2);
      expect((await read(taskId, "unit"))?.log).toMatchObject({ removed: false, chunks: [{ text: "abcd" }] });
    });

    test("passados os 30 dias o texto sai e a leitura devolve removido, sem pedaco e com o mesmo tamanho lido", async () => {
      const taskId = await finished("r1");
      now = new Date(finishedAt.getTime() + DEPLOY_LOG_RETENTION_MS + MINUTE);

      expect((await sweep()).logsRemoved).toBe(1);

      expect(await chunksOf("r1")).toBe(0);
      expect((await read(taskId, "unit"))?.log).toEqual({ chunks: [], nextOffset: 4, cut: false, running: false, removed: true });
      expect((await read(taskId, "lint", 2))?.log).toMatchObject({ chunks: [], removed: true, nextOffset: 5 });
    });

    test("a etapa que nunca teve texto nao diz removido: nao ha o que mostrar nem o que ter removido", async () => {
      const taskId = await finished("r1");
      now = new Date(finishedAt.getTime() + DEPLOY_LOG_RETENTION_MS + MINUTE);
      await sweep();

      expect((await read(taskId, "deploy"))?.log).toMatchObject({ chunks: [], removed: false, nextOffset: 0 });
    });

    test("a tarefa, o instantaneo, as etapas e os tempos continuam", async () => {
      const taskId = await finished("r1");
      const before = await stored(taskId);
      now = new Date(finishedAt.getTime() + DEPLOY_LOG_RETENTION_MS + MINUTE);

      await sweep();

      expect(await stored(taskId)).toEqual(before);
      const task = await taskRow(taskId);
      expect(task.status).toBe("completed");
      expect(task.finished_at).toBe(FINISHED);
    });

    test("a execucao interrompida tambem perde o texto 30 dias depois do ultimo relato", async () => {
      const created = await start("r1");
      await put("r1", "unit", 0, "abcd", 4);
      const last = await reportedAt("r1");

      now = new Date(last.getTime() + 11 * MINUTE);
      await sweep();
      expect(await chunksOf("r1")).toBe(1);

      now = new Date(last.getTime() + DEPLOY_LOG_RETENTION_MS + MINUTE);
      expect((await sweep()).logsRemoved).toBe(1);
      expect(await chunksOf("r1")).toBe(0);
      expect((await read(created.taskId, "unit"))?.log).toMatchObject({ removed: true, nextOffset: 4 });
    });

    test("varrer de novo nao muda nada", async () => {
      await finished("r1");
      now = new Date(finishedAt.getTime() + DEPLOY_LOG_RETENTION_MS + MINUTE);
      await sweep();

      expect(await sweep()).toEqual({ interrupted: 0, logsRemoved: 0 });
    });
  });
});
