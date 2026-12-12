import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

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

test("the chat creates a conversation and "Ver conversa" opens its summary page, which stays linked to the chat", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Planeje minha semana de estudos");

  const log = page.getByRole("log");
  await expect(log.getByText("Resposta simulada do Hermes.")).toBeVisible();

  // Aceita a primeira mensagem, a conversa existe (ainda uma tarefa no armazenamento antigo): "Ver conversa" leva ao
  // resumo dela, na rota de conversa, que le so `GET /api/requests/:id`.
  await chat(page).getByRole("link", { name: "Ver conversa" }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/conversas/[^/]+$`));
  await expect(page.getByRole("heading", { name: "Planeje minha semana de estudos" })).toBeVisible();
  await expect(page.getByText("1 turno")).toBeVisible();

  // A conversa continua no Assistente: o atalho do detalhe reabre o chat com ela carregada.
  await page.getByRole("button", { name: "Continuar a conversa de onde parou" }).click();
  await expect(log.getByText("Planeje minha semana de estudos")).toBeVisible();
  await expect(log.getByText("Resposta simulada do Hermes.")).toBeVisible();

  // E a tarefa de chat esta na lista de tarefas, na gaveta das finalizadas (a conversa nasce revisada).
  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await page.getByRole("button", { name: /^Finalizadas/ }).click();
  await expect(page.getByRole("link", { name: /Planeje minha semana de estudos/ })).toBeVisible();
});
