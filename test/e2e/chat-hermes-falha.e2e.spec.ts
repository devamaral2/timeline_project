import { expect, type Page } from "@playwright/test";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

// As respostas e as falhas simuladas vem de `model-mocks.mjs` (`falhaprimeiro` falha so a primeira vez de cada texto).
const chat = (page: Page) => page.getByRole("dialog", { name: "Buscar e criar" });

async function sendChatMessage(page: Page, userId: string, text: string) {
  await page.goto(`${process.env.E2E_WEB_URL}/${userId}`);
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("textbox", { name: "Mensagem para a IA" }).fill(text);
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
}

test("when the model fails the chat shows a clear message and trying again shows the answer", async ({ page, owner }) => {
  const message = "Qual é o meu plano de leitura falhaprimeiro";
  await sendChatMessage(page, owner.id, message);

  const log = page.getByRole("log");
  await expect(log.getByText("Não consegui concluir o pedido. Tente de novo em instantes.")).toBeVisible();
  await expect(chat(page).getByRole("status")).toHaveText("Não deu certo");
  await expect(log.getByText("Resposta simulada do Hermes.")).toHaveCount(0);

  await log.getByRole("button", { name: "Tentar de novo" }).click();

  await expect(log.getByText("Resposta simulada do Hermes.")).toBeVisible();
  // A falha sai da conversa, e a mensagem da pessoa aparece uma vez so.
  await expect(log.getByText("Não consegui concluir o pedido. Tente de novo em instantes.")).toHaveCount(0);
  await expect(log.getByText(message)).toHaveCount(1);
  await expect(log.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
});

test("the chat creates a chat task and the conversation stays linked to it", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Planeje minha semana de estudos");

  const log = page.getByRole("log");
  await expect(log.getByText("Resposta simulada do Hermes.")).toBeVisible();

  // Aceita a primeira mensagem, a conversa e uma tarefa: "Ver tarefa" leva ao detalhe dela.
  await chat(page).getByRole("link", { name: "Ver tarefa" }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/tarefas/[^/]+$`));
  await expect(page.getByRole("heading", { name: "Planeje minha semana de estudos" })).toBeVisible();
  await expect(page.getByText("1 turno")).toBeVisible();

  // A conversa continua no Assistente: o atalho do detalhe reabre o chat com ela carregada.
  await page.getByRole("button", { name: "Continuar a conversa de onde parou" }).click();
  await expect(log.getByText("Planeje minha semana de estudos")).toBeVisible();
  await expect(log.getByText("Resposta simulada do Hermes.")).toBeVisible();

  // E a tarefa de chat esta na lista de tarefas, na gaveta das finalizadas (a conversa nasce revisada).
  await page.goto(`${process.env.E2E_WEB_URL}/${owner.id}/tarefas`);
  await page.getByRole("button", { name: /^Finalizadas/ }).click();
  await expect(page.getByRole("link", { name: /Planeje minha semana de estudos/ })).toBeVisible();
});
