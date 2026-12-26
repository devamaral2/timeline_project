import { expect } from "@playwright/test";
import { sendChatMessage } from "./chat";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename, { model: true });

// A IA simulada (a roteadora e o roteiro do agente do worker, que pergunta o horario e chama `create_scheduled_task`) esta em
// `model-mocks.mjs`. O texto da resposta e o que o roteiro escreve; o que o teste prova e a tarefa criada no agents.db.
test("asking the chat for a routine without a time gets a question, and the answer creates a task that waits for the person to activate it", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Todo dia útil, resuma meus e-mails");

  const log = page.getByRole("log");
  await expect(log.getByText("A que horas devo fazer isso?")).toBeVisible();

  await page.getByRole("textbox", { name: "Mensagem para a IA" }).fill("às 7h");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();

  await expect(log).toContainText("Criei a tarefa agendada “Resumo dos e-mails”.");
  await expect(log).toContainText("Regra: Dias úteis · 07:00");
  await expect(log).toContainText("Ela só roda depois que você a ativar.");
  // O cartao da tarefa criada: aguarda a ativacao (ADR 0081) e se ativa ali mesmo.
  const card = log.getByRole("list", { name: "Tarefas agendadas desta resposta" });
  await expect(card).toContainText("Aguardando sua ativação");

  // A tarefa agendada vive no agents.db (S26): ela sai da lista de tarefas e aparece nas execucoes como uma thread (S29b, ADR 0045).
  const scheduled = async () =>
    (await (await page.request.get(webUrl("/api/requests/scheduled"))).json()) as { name: string; status: string; nextRunAt?: string }[];
  const [waiting] = await scheduled();
  expect(waiting).toMatchObject({ name: "Resumo dos e-mails", status: "awaiting_activation" });
  expect(waiting?.nextRunAt).toBeUndefined();

  await card.getByRole("button", { name: "Ativar" }).click();

  await expect(card).toContainText("Tarefa agendada ativada");
  const [active] = await scheduled();
  expect(active?.status).toBe("preparing");
  expect(active?.nextRunAt).toBeDefined();
});
