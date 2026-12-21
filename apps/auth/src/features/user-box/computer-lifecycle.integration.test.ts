import { afterEach, describe, expect, it } from "vitest";
import { Clock } from "../../common/clock";
import type { AuthDatabase } from "../../db/client";
import { FakeBoxController } from "../../testing/fake-box-controller";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../testing/sqlite-test-database";
import { ComputerLifecycle, type ComputerLifecycleOptions } from "./computer-lifecycle";
import { UserBoxRequestRepository } from "./user-box-requests.repository";
import { UserComputerRepository } from "./user-computers.repository";

class MovableClock extends Clock {
  value = new Date("2026-12-20T12:00:00.000Z");
  now(): Date {
    return this.value;
  }
  advance(ms: number): void {
    this.value = new Date(this.value.getTime() + ms);
  }
}

let fixtures: AuthTestDatabase[] = [];
const running: ComputerLifecycle[] = [];
afterEach(async () => {
  for (const lifecycle of running.splice(0)) await lifecycle.stop();
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

/** O auth de um teste: o banco, o relogio, o controlador de mentira e o ciclo de vida ligado nos tres. */
async function auth(options: Partial<ComputerLifecycleOptions> = {}) {
  const fixture = await createAuthTestDatabase();
  fixtures.push(fixture);
  const db = fixture.open();
  const clock = new MovableClock();
  const controller = new FakeBoxController();
  /** Um processo do auth sobre o mesmo arquivo, como depois de uma reinicializacao. */
  const boot = (database: AuthDatabase = fixture.open()) => {
    const lifecycle = new ComputerLifecycle({
      requests: new UserBoxRequestRepository(database),
      computers: new UserComputerRepository(database),
      controller,
      clock,
      maxAwake: 3,
      retryAfterMs: 30_000,
      ...options,
    });
    running.push(lifecycle);
    return lifecycle;
  };
  const addUser = async (...ids: string[]) => {
    for (const id of ids) {
      await db.query("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ($1, $2, $3, 'pending_invite', $4, $4)", [id, `${id}@example.com`, id.toUpperCase(), clock.now()]);
    }
  };
  const setStatus = (id: string, status: string) => db.query("UPDATE users SET status = $2 WHERE id = $1", [id, status]);
  const removeUser = (id: string) => db.query("DELETE FROM users WHERE id = $1", [id]);
  return { db, clock, controller, boot, lifecycle: boot(db), addUser, setStatus, removeUser };
}

const states = async (lifecycle: ComputerLifecycle, ...ids: string[]) => Promise.all(ids.map(async (id) => (await lifecycle.status(id))?.state));

describe("o computador de quem nasce (ADR 0057 e 0064)", () => {
  it("toda pessoa ganha o computador, dormindo, com o endereco que o controlador respondeu; o que falhou volta depois da espera", async () => {
    const { lifecycle, controller, clock, addUser } = await auth();
    await addUser("a", "b");
    controller.failing.add("ensure:b");

    await lifecycle.settle();
    await lifecycle.settle();
    expect(controller.asked).toEqual(["ensure:a", "ensure:b"]);
    expect(await lifecycle.status("a")).toEqual({ state: "paused", address: "http://box-of-a", awake: 0, max: 3 });
    expect(controller.on).toEqual([]);

    controller.failing.clear();
    clock.advance(30_000);
    await lifecycle.settle();
    expect(controller.asked).toEqual(["ensure:a", "ensure:b", "ensure:b"]);
    expect((await lifecycle.status("b"))?.address).toBe("http://box-of-b");
  });

  it("acordar liga e responde o endereco; pausar desliga", async () => {
    const { lifecycle, controller, addUser } = await auth();
    await addUser("a");
    await lifecycle.settle();

    await lifecycle.wake("a");
    await lifecycle.settle();
    expect(await lifecycle.status("a")).toEqual({ state: "running", address: "http://box-of-a", awake: 1, max: 3 });
    expect(controller.on).toEqual(["a"]);

    await lifecycle.pause("a");
    await lifecycle.settle();
    expect(await lifecycle.status("a")).toMatchObject({ state: "paused", awake: 0 });
    expect(controller.on).toEqual([]);
  });

  it("quem nao existe nao acorda nada", async () => {
    const { lifecycle, controller } = await auth();

    expect(await lifecycle.wake("ninguem")).toBeUndefined();
    await lifecycle.settle();
    expect(controller.asked).toEqual([]);
  });
});

describe("o maximo de computadores ligados ao mesmo tempo", () => {
  it("muitos pedidos ao mesmo tempo nunca passam dele; o resto espera por ordem de chegada, com o motivo, e entra quando um pausa", async () => {
    const { lifecycle, controller, addUser } = await auth();
    const ids = Array.from({ length: 12 }, (_, index) => `u${String(index).padStart(2, "0")}`);
    await addUser(...ids);
    await lifecycle.settle();
    const arrival = [...ids].reverse();

    await Promise.all(arrival.flatMap((id) => [lifecycle.wake(id), lifecycle.wake(id)]));
    await lifecycle.settle();

    expect(controller.peak).toBe(3);
    expect(controller.on).toEqual(arrival.slice(0, 3).sort());
    for (const id of arrival.slice(3)) expect(await lifecycle.status(id)).toMatchObject({ state: "waiting", reason: "limit", awake: 3, max: 3 });

    // Quem pede de novo nao perde o lugar.
    await lifecycle.wake(arrival[3] as string);
    for (const id of arrival) {
      await lifecycle.pause(id);
      await lifecycle.settle();
      const next = arrival[arrival.indexOf(id) + 3];
      if (next) expect(await lifecycle.status(next)).toMatchObject({ state: "running" });
    }
    expect(controller.peak).toBe(3);
    expect(controller.on).toEqual([]);
  });

  it("quem desiste enquanto espera sai da fila sem passar pelo controlador", async () => {
    const { lifecycle, controller, addUser } = await auth({ maxAwake: 1 });
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await lifecycle.settle();

    await lifecycle.pause("b");
    await lifecycle.pause("a");
    await lifecycle.settle();

    expect(await states(lifecycle, "a", "b")).toEqual(["paused", "paused"]);
    expect(controller.asked).not.toContain("wake:b");
    expect(controller.asked).not.toContain("pause:b");
  });

  it("um acordar que falha libera a vaga, nao trava a fila e tenta de novo depois", async () => {
    const { lifecycle, controller, clock, addUser } = await auth({ maxAwake: 1 });
    await addUser("a", "b", "c");
    await lifecycle.settle();
    controller.failing.add("wake:a");
    const answer = controller.holdStart("a");

    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await lifecycle.wake("c");
    answer();
    await lifecycle.settle();

    expect(controller.on).toEqual(["b"]);
    expect(controller.peak).toBe(1);
    expect(await lifecycle.status("a")).toMatchObject({ state: "waiting", reason: "start_failed" });

    controller.failing.clear();
    clock.advance(30_000);
    // Quem falhou foi para o fim da fila: c chegou antes da nova tentativa.
    await lifecycle.pause("b");
    await lifecycle.settle();
    expect(controller.on).toEqual(["c"]);
    await lifecycle.pause("c");
    await lifecycle.settle();
    expect(controller.on).toEqual(["a"]);
  });

  it("sozinho na fila, o que falhou espera o intervalo antes da nova tentativa", async () => {
    const { lifecycle, controller, clock, addUser } = await auth();
    await addUser("a");
    await lifecycle.settle();
    controller.failing.add("wake:a");
    await lifecycle.wake("a");
    await lifecycle.settle();
    controller.failing.clear();

    clock.advance(29_000);
    await lifecycle.settle();
    expect(controller.on).toEqual([]);

    clock.advance(1_000);
    await lifecycle.settle();
    expect(controller.on).toEqual(["a"]);
  });

  it("a vaga so abre quando o controlador confirma a pausa", async () => {
    const { lifecycle, controller, clock, addUser } = await auth({ maxAwake: 1 });
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await lifecycle.settle();
    controller.failing.add("pause:a");

    await lifecycle.pause("a");
    await lifecycle.settle();
    expect(await states(lifecycle, "a", "b")).toEqual(["pausing", "waiting"]);
    expect(controller.on).toEqual(["a"]);

    controller.failing.clear();
    clock.advance(30_000);
    await lifecycle.settle();
    expect(controller.on).toEqual(["b"]);
    expect(controller.peak).toBe(1);
  });

  it("pausar no meio de um acordar termina dormindo", async () => {
    const { lifecycle, controller, addUser } = await auth();
    await addUser("a");
    await lifecycle.settle();
    const answer = controller.holdStart("a");
    await lifecycle.wake("a");

    await lifecycle.pause("a");
    answer();
    await lifecycle.settle();

    expect(await lifecycle.status("a")).toMatchObject({ state: "paused", awake: 0 });
    expect(controller.on).toEqual([]);
  });

  it("um acordar demorado nao segura o computador dos outros", async () => {
    const { lifecycle, controller, addUser } = await auth();
    await addUser("a", "b");
    await lifecycle.settle();
    const answer = controller.holdStart("a");

    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await expect.poll(async () => (await lifecycle.status("b"))?.state).toBe("running");
    expect((await lifecycle.status("a"))?.state).toBe("waking");

    answer();
    await lifecycle.settle();
    expect((await lifecycle.status("a"))?.state).toBe("running");
  });
});

describe("pessoa suspensa ou desativada", () => {
  it.each(["suspended", "disabled"])("%s: o computador pausa e nao acorda; reativada, acorda com os arquivos no lugar", async (status) => {
    const { lifecycle, controller, addUser, setStatus } = await auth({ maxAwake: 1 });
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await lifecycle.settle();
    const disk = controller.computers.get("a")?.disk;

    await setStatus("a", status);
    await lifecycle.settle();
    expect(controller.on).toEqual(["b"]);
    expect(await lifecycle.wake("a")).toMatchObject({ state: "paused" });
    await lifecycle.settle();
    expect(controller.on).toEqual(["b"]);

    await setStatus("a", "pending_invite");
    await lifecycle.settle();
    // Reativar nao acorda ninguem sozinho.
    expect(controller.computers.get("a")).toEqual({ disk, on: false });
    await lifecycle.pause("b");
    await lifecycle.wake("a");
    await lifecycle.settle();
    expect(controller.computers.get("a")).toEqual({ disk, on: true });
  });

  it("suspensa enquanto espera vaga, sai da fila", async () => {
    const { lifecycle, controller, addUser, setStatus } = await auth({ maxAwake: 1 });
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await lifecycle.settle();

    await setStatus("b", "suspended");
    await lifecycle.pause("a");
    await lifecycle.settle();

    expect(controller.on).toEqual([]);
    expect(controller.asked).not.toContain("wake:b");
  });
});

describe("apagar a pessoa no banco do auth", () => {
  it("apaga o computador e os arquivos dela, mesmo com o auth e o controlador falhando no meio, e o de outra pessoa fica", async () => {
    const { lifecycle, controller, clock, boot, addUser, removeUser } = await auth();
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await lifecycle.settle();
    const other = { ...controller.computers.get("b") };
    controller.failing.add("delete:a");

    await removeUser("a");
    await lifecycle.settle();
    expect(controller.computers.has("a")).toBe(true);
    await lifecycle.stop();

    const restarted = boot();
    await restarted.reopen();
    await restarted.settle();
    expect(controller.computers.has("a")).toBe(true);

    controller.failing.clear();
    clock.advance(30_000);
    await restarted.settle();
    expect(controller.computers.has("a")).toBe(false);
    expect(controller.computers.get("b")).toEqual(other);
    expect(await restarted.status("a")).toBeUndefined();
    expect(controller.asked.filter((call) => call.startsWith("delete:"))).not.toContain("delete:b");
  });

  it("o pedido de exclusao nasce na mesma transacao: um DELETE desfeito nao apaga nada", async () => {
    const { db, lifecycle, controller, addUser } = await auth();
    await addUser("a");
    await lifecycle.settle();

    await expect(
      db.transaction(async (tx) => {
        await tx.query("DELETE FROM users WHERE id = 'a'");
        throw new Error("desfaz");
      }),
    ).rejects.toThrow("desfaz");
    await lifecycle.settle();

    expect(controller.computers.has("a")).toBe(true);
    expect(controller.asked).not.toContain("delete:a");
  });

  it("apagada antes de ter computador, ou no meio de um acordar, nao deixa computador para tras; a vaga abre depois de apagado", async () => {
    const { lifecycle, controller, addUser, removeUser } = await auth({ maxAwake: 1 });
    await addUser("nova");
    await removeUser("nova");
    await lifecycle.settle();
    expect(controller.computers.size).toBe(0);

    await addUser("a", "b");
    await lifecycle.settle();
    const answer = controller.holdStart("a");
    await lifecycle.wake("a");
    await lifecycle.wake("b");
    await removeUser("a");
    await lifecycle.tick();
    expect(controller.on).toEqual(["a"]);
    expect((await lifecycle.status("b"))?.state).toBe("waiting");

    answer();
    await lifecycle.settle();
    expect(controller.computers.has("a")).toBe(false);
    expect(controller.on).toEqual(["b"]);
    expect(controller.peak).toBe(1);
  });
});

describe("a subida do auth", () => {
  it("reaplica todos os computadores sem acordar quem dorme nem pausar quem esta ligado, e quem nao tem ganha um", async () => {
    const { db, lifecycle, controller, boot, addUser } = await auth();
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.settle();
    const disks = new Map([...controller.computers].map(([id, computer]) => [id, computer.disk]));
    await lifecycle.stop();
    await addUser("c");
    // Um registro apagado a mao volta na subida.
    await db.query("DELETE FROM user_computers WHERE user_id = 'b'");
    await db.query("DELETE FROM user_box_requests WHERE user_id = 'b'");
    controller.asked.length = 0;

    const restarted = boot();
    await restarted.reopen();
    await restarted.settle();

    expect(controller.asked.sort()).toEqual(["ensure:a", "ensure:b", "ensure:c"]);
    expect(controller.on).toEqual(["a"]);
    expect(await states(restarted, "a", "b", "c")).toEqual(["running", "paused", "paused"]);
    expect(controller.computers.get("a")?.disk).toBe(disks.get("a"));
    expect(controller.computers.get("b")?.disk).toBe(disks.get("b"));
  });

  it("uma imagem nova do computador reaplica todos sem reiniciar o auth, sem acordar quem dorme nem pausar quem esta ligado", async () => {
    const { lifecycle, controller, addUser } = await auth();
    await addUser("a", "b");
    await lifecycle.wake("a");
    await lifecycle.settle();
    controller.asked.length = 0;

    await lifecycle.checkRevision();
    await lifecycle.settle();
    expect(controller.asked).toEqual([]);

    controller.currentRevision = "rev-2";
    controller.failing.add("revision:*");
    await lifecycle.checkRevision();
    controller.failing.clear();
    await lifecycle.checkRevision();
    await lifecycle.settle();
    await lifecycle.checkRevision();
    await lifecycle.settle();

    expect(controller.asked.sort()).toEqual(["ensure:a", "ensure:b"]);
    expect(controller.on).toEqual(["a"]);
    expect(await states(lifecycle, "a", "b")).toEqual(["running", "paused"]);
  });

  it("um acordar interrompido pela reinicializacao e pedido de novo", async () => {
    const { lifecycle, controller, boot, addUser } = await auth();
    await addUser("a");
    await lifecycle.settle();
    controller.holdStart("a");
    await lifecycle.wake("a");
    await expect.poll(() => controller.asked).toContain("wake:a");
    await lifecycle.stop();
    controller.holdStart("a")();

    const restarted = boot();
    await restarted.reopen();
    await restarted.settle();

    expect((await restarted.status("a"))?.state).toBe("running");
  });

  it("o que o controlador diz que esta ligado conta no maximo, e o ligado que dorme la libera a vaga", async () => {
    const { lifecycle, controller, boot, addUser, setStatus } = await auth({ maxAwake: 2 });
    await addUser("a", "b", "c");
    await lifecycle.wake("a");
    await lifecycle.settle();
    await lifecycle.stop();
    // Ligado por fora do auth, e o de `a` desligado por fora.
    controller.computers.set("b", { disk: "disk-b", on: true });
    controller.computers.set("c", { disk: "disk-c", on: true });
    await setStatus("c", "suspended");
    const a = controller.computers.get("a");
    if (a) a.on = false;

    const restarted = boot();
    await restarted.reopen();
    await restarted.settle();

    expect(await states(restarted, "a", "b", "c")).toEqual(["paused", "running", "paused"]);
    expect((await restarted.status("b"))?.awake).toBe(1);
    expect(controller.on).toEqual(["b"]);
  });
});
