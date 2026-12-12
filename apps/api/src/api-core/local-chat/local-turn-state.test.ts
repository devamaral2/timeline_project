import type { LocalChatTurnStatus } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { localTurnStateOf, localTurnStatusOf } from "./local-turn-state";

describe("o status que o desktop relata e o estado da execucao", () => {
  test.each([
    ["preparing", { status: "queued", phase: "preparing" }],
    ["running", { status: "running", phase: "running" }],
    ["waiting", { status: "running", phase: "waiting" }],
    ["completed", { status: "succeeded", phase: "completed" }],
    ["failed", { status: "failed", phase: "failed" }],
    ["cancelled", { status: "cancelled", phase: "cancelled" }],
    ["interrupted", { status: "failed", phase: "interrupted" }],
  ] as const)("%s vira %j", (reported, state) => {
    expect(localTurnStateOf(reported)).toEqual(state);
  });

  test.each(["preparing", "running", "waiting", "completed", "failed", "cancelled", "interrupted"] as LocalChatTurnStatus[])(
    "o estado de %s volta ao mesmo status",
    (reported) => {
      expect(localTurnStatusOf(localTurnStateOf(reported))).toBe(reported);
    },
  );

  test("o que a varredura grava (falha com a fase interrupted) volta a interrompido, e uma execucao sem fase tem o status por padrao", () => {
    expect(localTurnStatusOf({ status: "failed", phase: "interrupted" })).toBe("interrupted");
    expect(localTurnStatusOf({ status: "queued", phase: null })).toBe("preparing");
    expect(localTurnStatusOf({ status: "running", phase: null })).toBe("running");
    expect(localTurnStatusOf({ status: "succeeded", phase: "waiting" })).toBe("completed");
  });
});
