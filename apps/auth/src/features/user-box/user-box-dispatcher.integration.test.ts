import { afterEach, describe, expect, it } from "vitest";
import { Clock } from "../../common/clock";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../testing/sqlite-test-database";
import { UserBoxDispatcher } from "./user-box-dispatcher";
import { UserBoxRequestRepository } from "./user-box-requests.repository";

class MovableClock extends Clock {
  constructor(public value: Date) {
    super();
  }
  now(): Date {
    return this.value;
  }
}

let fixture: AuthTestDatabase | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

const insertUser = (id: string, at: Date) =>
  fixture?.open().query("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ($1, $2, $3, 'pending_invite', $4, $4)", [id, `${id}@example.com`, id.toUpperCase(), at]);

describe("o despachante do box de cada usuario (ADR 0057)", () => {
  it("entrega ao controlador o pedido de cada usuario novo, uma vez, e o que falhou volta depois da espera", async () => {
    fixture = await createAuthTestDatabase();
    const db = fixture.open();
    const clock = new MovableClock(new Date("2026-12-20T12:00:00.000Z"));
    await insertUser("a", clock.now());
    await insertUser("b", clock.now());
    const asked: string[] = [];
    let failB = true;
    const dispatcher = new UserBoxDispatcher({
      requests: new UserBoxRequestRepository(db),
      controller: {
        requestBox: async (userId) => {
          asked.push(userId);
          if (userId === "b" && failB) throw new Error("box-controller answered 503");
        },
      },
      clock,
      retryAfterMs: 30_000,
    });

    expect(await dispatcher.runOnce()).toBe(1);
    expect(asked).toEqual(["a", "b"]);
    // Antes da espera, o que falhou nao volta; e o que foi entregue nunca volta.
    expect(await dispatcher.runOnce()).toBe(0);
    expect(asked).toEqual(["a", "b"]);

    failB = false;
    clock.value = new Date(clock.value.getTime() + 30_000);
    expect(await dispatcher.runOnce()).toBe(1);
    expect(asked).toEqual(["a", "b", "b"]);

    const rows = await db.query<{ user_id: string; attempts: number; last_error: string | null; delivered_at: Date | null }>(
      "SELECT user_id, attempts, last_error, delivered_at FROM user_box_requests ORDER BY user_id",
    );
    expect(rows.rows.map(({ user_id, attempts, last_error, delivered_at }) => ({ user_id, attempts, last_error, delivered: delivered_at !== null }))).toEqual([
      { user_id: "a", attempts: 1, last_error: null, delivered: true },
      { user_id: "b", attempts: 2, last_error: null, delivered: true },
    ]);
  });

  it("um usuario criado depois entra na rodada seguinte", async () => {
    fixture = await createAuthTestDatabase();
    const db = fixture.open();
    const clock = new MovableClock(new Date("2026-12-20T12:00:00.000Z"));
    const asked: string[] = [];
    const dispatcher = new UserBoxDispatcher({ requests: new UserBoxRequestRepository(db), controller: { requestBox: async (id) => void asked.push(id) }, clock });

    expect(await dispatcher.runOnce()).toBe(0);
    await insertUser("novo", clock.now());
    expect(await dispatcher.runOnce()).toBe(1);
    expect(asked).toEqual(["novo"]);
  });
});
