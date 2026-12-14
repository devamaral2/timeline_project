import type { AgentRunStatus } from "@repo/contracts";
import { expect, test } from "vitest";
import { agentRunStatusName } from "./run-list";

test("cada status tem o nome que a tela mostra", () => {
  expect((["queued", "running", "awaiting_user", "succeeded", "failed", "cancelled"] as AgentRunStatus[]).map(agentRunStatusName)).toEqual([
    "Na fila",
    "Em andamento",
    "Aguardando resposta",
    "Concluída",
    "Falhou",
    "Cancelada",
  ]);
});
