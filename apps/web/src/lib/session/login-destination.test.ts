import { expect, test } from "vitest";
import { destinationAfterLogin, loginPathFor, SESSION_ENDED_MESSAGE, sessionEndedNotice } from "./login-destination";

test("the login path carries the destination, and the notice only when the session ended", () => {
  expect(loginPathFor("/u1/tarefas?aba=1", false)).toBe("/?next=%2Fu1%2Ftarefas%3Faba%3D1");
  expect(loginPathFor("/u1/tarefas", true)).toBe("/?next=%2Fu1%2Ftarefas&sessao=acabou");
});

test("the notice shows only for an ended session", () => {
  expect(sessionEndedNotice("?next=%2Fu1&sessao=acabou")).toBe(SESSION_ENDED_MESSAGE);
  expect(sessionEndedNotice("?next=%2Fu1")).toBeNull();
  expect(sessionEndedNotice("")).toBeNull();
});

test("goes to the requested route of the user, and to the agenda without one", () => {
  expect(destinationAfterLogin("?next=%2Fu1%2Ftarefas%3Fa%3D1%23x", "u1")).toBe("/u1/tarefas?a=1#x");
  expect(destinationAfterLogin("?next=%2Fu1", "u1")).toBe("/u1");
  expect(destinationAfterLogin("", "u1")).toBe("/u1");
});

test.each([
  ["//example.com/roubo"],
  ["/\\example.com"],
  ["https://example.com/u1"],
  ["/u2/tarefas"],
  ["/u10/tarefas"],
  ["/u1\n/x"],
])("ignores a destination that is not a route of the user: %s", (next) => {
  expect(destinationAfterLogin(`?next=${encodeURIComponent(next)}`, "u1")).toBe("/u1");
});
