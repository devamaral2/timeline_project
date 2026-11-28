import { expect, test } from "vitest";
import { userMessageMeta } from "./user-message-time";
import type { AgentChatMessage } from "./use-agent-chat";

function said(id: string, at?: string): AgentChatMessage {
  return { id, role: "user", text: id, at };
}

function answer(id: string): AgentChatMessage {
  return { id, role: "assistant", text: id, entities: [] };
}

// 2026-11-20 e 21 em UTC-3: 10:00Z é 07:00 em São Paulo.
test("a primeira fala da pessoa leva a hora, sem a data", () => {
  const meta = userMessageMeta([said("m1", "2026-11-20T10:42:00Z")]);
  expect(meta.get("m1")).toBe("07:42 · você");
});

test("a fala enviada menos de 10 minutos depois da anterior fica sem a linha", () => {
  const meta = userMessageMeta([
    said("m1", "2026-11-20T10:00:00Z"),
    answer("a1"),
    said("m2", "2026-11-20T10:09:59Z"),
  ]);
  expect(meta.has("m1")).toBe(true);
  expect(meta.has("m2")).toBe(false);
});

test("a fala enviada 10 minutos ou mais depois da anterior leva a hora", () => {
  const meta = userMessageMeta([said("m1", "2026-11-20T10:00:00Z"), said("m2", "2026-11-20T10:10:00Z")]);
  expect(meta.get("m2")).toBe("07:10 · você");
});

test("os 10 minutos contam da fala anterior da pessoa, não da resposta nem da última linha mostrada", () => {
  const meta = userMessageMeta([
    said("m1", "2026-11-20T10:00:00Z"),
    said("m2", "2026-11-20T10:08:00Z"),
    said("m3", "2026-11-20T10:16:00Z"),
  ]);
  expect([...meta.keys()]).toEqual(["m1"]);
});

test("se a anterior foi em outro dia, a linha leva a data curta junto da hora", () => {
  const meta = userMessageMeta([said("m1", "2026-11-20T10:00:00Z"), said("m2", "2026-11-21T10:30:00Z")]);
  expect(meta.get("m2")).toBe("21 nov, 07:30 · você");
});

test("a virada do dia sozinha, com menos de 10 minutos, não mostra a linha", () => {
  const meta = userMessageMeta([said("m1", "2026-11-21T02:55:00Z"), said("m2", "2026-11-21T03:03:00Z")]);
  expect(meta.has("m2")).toBe(false);
});

test("o dia é o do fuso da timeline, não o do UTC", () => {
  const meta = userMessageMeta([said("m1", "2026-11-21T01:00:00Z"), said("m2", "2026-11-21T04:00:00Z")]);
  expect(meta.get("m2")).toBe("21 nov, 01:00 · você");
});

test("a fala sem hora conhecida não leva linha e não conta como anterior", () => {
  const meta = userMessageMeta([said("m1"), said("m2", "2026-11-20T10:00:00Z"), said("m3", "2026-11-20T10:05:00Z")]);
  expect([...meta.keys()]).toEqual(["m2"]);
});
