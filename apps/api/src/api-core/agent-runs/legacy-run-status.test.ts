import { expect, test } from "vitest";
import { runForClient } from "./legacy-run-status";

const waiting = { id: "r1", status: "awaiting_user" as const, phase: null };

test("sem o aviso do cliente, Aguardando resposta sai como os clientes publicados leem: concluida, fase waiting", () => {
  expect(runForClient(waiting, {})).toEqual({ id: "r1", status: "succeeded", phase: "waiting" });
  expect(runForClient(waiting, { acceptStatus: undefined })).toEqual({ id: "r1", status: "succeeded", phase: "waiting" });
  // Um valor que nao e o aviso (outro status, lista) nao conta como aviso.
  expect(runForClient(waiting, { acceptStatus: "paused" }).status).toBe("succeeded");
  expect(runForClient(waiting, { acceptStatus: ["awaiting_user", "x"] }).status).toBe("succeeded");
});

test("com `acceptStatus=awaiting_user`, o cliente novo recebe o status como e", () => {
  expect(runForClient(waiting, { acceptStatus: "awaiting_user" })).toBe(waiting);
});

test("os outros status nao mudam, com ou sem o aviso", () => {
  const running = { id: "r2", status: "running" as const, phase: null };
  expect(runForClient(running, {})).toBe(running);
  expect(runForClient(running, { acceptStatus: "awaiting_user" })).toBe(running);
});
