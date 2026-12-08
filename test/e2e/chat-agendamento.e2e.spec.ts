import { expect } from "@playwright/test";
import { sendChatMessage } from "./chat";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

// A IA simulada (o JEV e o agente de agendamento) esta em `model-mocks.mjs`.
test("asking the chat for a routine without a time gets a question, and the answer creates the scheduled task", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Todo dia útil, resuma meus e-mails");

  const log = page.getByRole("log");
  await expect(log.getByText("A que horas devo fazer isso?")).toBeVisible();

  await page.getByRole("textbox", { name: "Mensagem para a IA" }).fill("às 7h");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();

  await expect(log).toContainText("Criei a tarefa agendada “Resumo dos e-mails”.");
  await expect(log).toContainText("Regra: Dias úteis · 07:00");
  await expect(log).toContainText("Próxima execução:");

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(page.getByRole("link", { name: "Resumo dos e-mails" })).toBeVisible();
});
