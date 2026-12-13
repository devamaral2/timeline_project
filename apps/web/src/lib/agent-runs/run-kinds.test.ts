import { AGENT_RUN_KINDS } from "@repo/contracts/agent-runs";
import { expect, test } from "vitest";
import { KNOWN_RUN_KINDS, runKindMeta } from "./run-kinds";

test("a web nomeia todos os tipos de execucao que o contrato define, e um tipo novo aparece com o proprio nome", () => {
  expect(AGENT_RUN_KINDS.filter((kind) => !KNOWN_RUN_KINDS.includes(kind))).toEqual([]);
  expect(runKindMeta("tipo-novo")).toMatchObject({ label: "tipo-novo", reviewable: true });
});
