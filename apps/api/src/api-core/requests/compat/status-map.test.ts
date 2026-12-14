import type { AgentRunStatus, RequestStatus } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { isFinalRequestStatus, isOpenRequestStatus, requestStatusOf } from "./status-map";

/** Cada linha e uma regra da tabela (status da execucao, fase) -> palavra que os clientes leem; os valores sao literais. */
const ROWS: Array<[AgentRunStatus, string | null, RequestStatus]> = [
  ["queued", null, "queued"],
  ["queued", "preparing", "queued"],
  ["queued", "waiting", "queued"],
  ["running", null, "running"],
  ["running", "running", "running"],
  ["running", "routing", "running"],
  ["running", "some-new-phase", "running"],
  ["running", "preparing", "queued"],
  ["running", "waiting", "waiting"],
  ["running", "awaiting_transcription", "waiting"],
  // A conversa local relata a fase do desktop tal como veio, antes de a execucao ser fechada.
  ["running", "completed", "completed"],
  ["running", "failed", "failed"],
  ["running", "cancelled", "cancelled"],
  ["running", "interrupted", "interrupted"],
  ["succeeded", null, "completed"],
  ["succeeded", "completed", "completed"],
  ["succeeded", "routing", "completed"],
  // A pergunta que espera a resposta da pessoa: a execucao acabou, o pedido segue aberto.
  ["succeeded", "waiting", "waiting"],
  // Aguardando resposta (ADR 0046): o mesmo pedido aberto, qualquer que seja a fase. `RequestDto` nao tem o status novo.
  ["awaiting_user", null, "waiting"],
  ["awaiting_user", "asked", "waiting"],
  ["failed", null, "failed"],
  ["failed", "failed", "failed"],
  ["failed", "rolled_back", "failed"],
  ["failed", "interrupted", "interrupted"],
  ["cancelled", null, "cancelled"],
  ["cancelled", "interrupted", "cancelled"],
  ["cancelled", "waiting", "cancelled"],
];

describe("requestStatusOf", () => {
  test.each(ROWS)("(%s, %s) -> %s", (status, phase, expected) => {
    expect(requestStatusOf(status, phase)).toBe(expected);
  });
});

describe("estados abertos e finais", () => {
  test.each<[RequestStatus, boolean, boolean]>([
    ["queued", true, false],
    ["running", true, false],
    ["waiting", true, false],
    ["completed", false, true],
    ["failed", false, true],
    ["cancelled", false, true],
    ["interrupted", false, true],
  ])("%s: aberto %s, final %s", (status, open, final) => {
    expect(isOpenRequestStatus(status)).toBe(open);
    expect(isFinalRequestStatus(status)).toBe(final);
  });
});
