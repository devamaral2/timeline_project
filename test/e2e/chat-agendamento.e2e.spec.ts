import { expect } from "@playwright/test";
import { sendChatMessage } from "./chat";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename, { model: true });

// A IA simulada (a roteadora e o roteiro do agente do worker, que pergunta o horario e chama `create_scheduled_task`) esta em
// `model-mocks.mjs`. O texto da resposta e o que o roteiro escreve; o que o teste prova e a tarefa criada no agents.db.
test("asking the chat for a routine without a time gets a question, and the answer creates the scheduled task", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Todo dia útil, resuma meus e-mails");

  const log = page.getByRole("log");
  await expect(log.getByText("A que horas devo fazer isso?")).toBeVisible();

  await page.getByRole("textbox", { name: "Mensagem para a IA" }).fill("às 7h");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();

  await expect(log).toContainText("Criei a tarefa agendada “Resumo dos e-mails”.");
  await expect(log).toContainText("Regra: Dias úteis · 07:00");
  await expect(log).toContainText("Próxima execução:");

  // A tarefa agendada vive no agents.db (S26): ela sai da lista de tarefas e aparece nas execucoes como uma thread (S29b, ADR 0045).
  const listed = (await (await page.request.get(webUrl("/api/requests/scheduled"))).json()) as { name: string }[];
  expect(listed.map((task) => task.name)).toContain("Resumo dos e-mails");
});
