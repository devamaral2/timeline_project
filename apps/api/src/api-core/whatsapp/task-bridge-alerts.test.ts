import { expect, test } from "vitest";
import type { CreateTaskInput } from "@repo/contracts";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { TaskBridgeAlerts } from "./task-bridge-alerts";

const NOW = new Date("2026-12-08T20:00:00.000Z");

function setup(ownerUserId: string | null = "owner-1") {
  const created: { input: CreateTaskInput; actor: AuthenticatedUser }[] = [];
  const alerts = new TaskBridgeAlerts({ execute: async (input, actor) => { created.push({ input, actor }); return { taskId: "t1" }; } }, () => ownerUserId ?? undefined, () => NOW);
  return { alerts, created };
}

test("a queda longa vira uma tarefa do dono, marcada para daqui a um minuto com aviso na hora", async () => {
  const { alerts, created } = setup();

  await alerts.raise("connection_lost");

  expect(created).toHaveLength(1);
  expect(created[0]!.actor.userId).toBe("owner-1");
  expect(created[0]!.input).toMatchObject({
    name: "WhatsApp sem conexão",
    startedAt: "2026-12-08T20:01:00.000Z",
    notifyOffsetsMinutes: [1],
  });
  expect(created[0]!.input.description).toContain("10 minutos");
});

test("o aparelho desligado pede para parear de novo e diz onde", async () => {
  const { alerts, created } = setup();

  await alerts.raise("logged_out");

  expect(created[0]!.input.name).toBe("WhatsApp desconectado: pareie de novo");
  expect(created[0]!.input.description).toMatch(/QR/);
});

test("sem dono configurado o aviso falha, para a ponte registrar e tentar de novo", async () => {
  const { alerts, created } = setup(null);

  await expect(alerts.raise("logged_out")).rejects.toThrow(/AGENT_OWNER_USER_ID/);
  expect(created).toEqual([]);
});
