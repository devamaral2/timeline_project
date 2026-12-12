import { LeaseLostError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { TouchedEntity } from "./run-updates-port";
import { storeRunUpdates } from "./store-run-updates";

/** A porta de `entity.touched` da capability de dominio sobre o log da execucao no `agents.db`. */
let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

async function startRun() {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "voice", payload: {} });
  const [job] = await store.jobs.claim(["voice"], 1);
  if (!job) throw new Error("no job");
  return { run, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

const touched = async (runId: string) =>
  (await store.log.read(runId)).filter((entry) => entry.type === "entity.touched").map((entry) => entry.payload);

const task = (id: string, extra: Partial<TouchedEntity> = {}): TouchedEntity => ({ kind: "task", id, operation: "create", linkedTo: [], ...extra });

describe("storeRunUpdates", () => {
  test("grava uma atualizacao entity.touched por entidade, no formato do contrato, sem o nome (a leitura o resolve)", async () => {
    const { run, fence } = await startRun();
    const updates = storeRunUpdates({ store, runId: run.id, fence });

    await updates.recordTouched({
      runId: run.id,
      toolCallId: "call-1",
      entities: [
        task("t1", { linkedTo: [{ kind: "artifact", id: "a1" }] }),
        { kind: "artifact", id: "a1", artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: "t1" }] },
      ],
    });

    const written = await touched(run.id);
    expect(written).toEqual([
      { kind: "task", id: "t1", operation: "create", linkedTo: [{ kind: "artifact", id: "a1" }] },
      { kind: "artifact", id: "a1", artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: "t1" }] },
    ]);
    for (const payload of written) expect(parseAgentRunUpdateData("entity.touched", payload)?.success).toBe(true);
  });

  test("a repeticao da chamada (o retry, o worker que retoma) nao acrescenta nada, nem com outra instancia da porta", async () => {
    const { run, fence } = await startRun();
    const call = { runId: run.id, toolCallId: "call-1", entities: [task("t1")] };

    await storeRunUpdates({ store, runId: run.id, fence }).recordTouched(call);
    await storeRunUpdates({ store, runId: run.id, fence }).recordTouched(call);
    const same = storeRunUpdates({ store, runId: run.id, fence });
    await same.recordTouched(call);
    await same.recordTouched({ ...call, toolCallId: "call-2" });

    expect(await touched(run.id)).toHaveLength(1);
  });

  test("a mesma entidade com outra operacao e outra entidade gravam de novo", async () => {
    const { run, fence } = await startRun();
    const updates = storeRunUpdates({ store, runId: run.id, fence });

    await updates.recordTouched({ runId: run.id, toolCallId: "c1", entities: [task("t1")] });
    await updates.recordTouched({ runId: run.id, toolCallId: "c2", entities: [task("t1", { operation: "update" }), task("t2")] });

    expect((await touched(run.id)).map((entry) => [(entry as TouchedEntity).id, (entry as TouchedEntity).operation])).toEqual([
      ["t1", "create"],
      ["t1", "update"],
      ["t2", "create"],
    ]);
  });

  test("chamadas ao mesmo tempo com a mesma entidade gravam uma so", async () => {
    const { run, fence } = await startRun();
    const updates = storeRunUpdates({ store, runId: run.id, fence });

    await Promise.all([
      updates.recordTouched({ runId: run.id, toolCallId: "c1", entities: [task("t1")] }),
      updates.recordTouched({ runId: run.id, toolCallId: "c2", entities: [task("t1"), task("t2")] }),
    ]);

    expect(await touched(run.id)).toHaveLength(2);
  });

  test("o worker que perdeu o lease nao grava, e a execucao de outro nao entra por esta porta", async () => {
    const { run, fence } = await startRun();
    const stale = storeRunUpdates({ store, runId: run.id, fence: { ...fence, fencingToken: fence.fencingToken + 1 } });

    await expect(stale.recordTouched({ runId: run.id, toolCallId: "c1", entities: [task("t1")] })).rejects.toBeInstanceOf(LeaseLostError);
    expect(await touched(run.id)).toEqual([]);

    const live = storeRunUpdates({ store, runId: run.id, fence });
    await expect(live.recordTouched({ runId: "outra", toolCallId: "c1", entities: [task("t1")] })).rejects.toThrow(/outra/);
  });

  test("uma entidade que o contrato recusa nao e gravada", async () => {
    const { run, fence } = await startRun();
    const updates = storeRunUpdates({ store, runId: run.id, fence });

    await expect(
      updates.recordTouched({ runId: run.id, toolCallId: "c1", entities: [{ ...task("t1"), artifactType: "tipo-que-nao-existe" }] }),
    ).rejects.toThrow(/entity.touched/);
    expect(await touched(run.id)).toEqual([]);
  });
});
