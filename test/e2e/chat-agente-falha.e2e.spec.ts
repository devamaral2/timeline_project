import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { AGENT_DEFAULT_ANSWER, CHAT_TITLE_ANSWER } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

test("when the model fails the chat shows a clear message and trying again shows the answer", async ({ page, owner }) => {
  const message = "Qual é o meu plano de leitura falhaprimeiro";
  await sendChatMessage(page, owner.id, message);

  const log = page.getByRole("log");
  // O job do turno tenta 3 vezes antes de desistir (as 3 primeiras chamadas desse texto falham no mock): a falha demora.
  await expect(log.getByText("Algo deu errado. Tente de novo.")).toBeVisible({ timeout: 25_000 });
  await expect(chat(page).getByRole("status")).toHaveText("Não deu certo");
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toHaveCount(0);

  await log.getByRole("button", { name: "Tentar de novo" }).click();

  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();
  // A falha sai da conversa, e a mensagem da pessoa aparece uma vez so.
  await expect(log.getByText("Algo deu errado. Tente de novo.")).toHaveCount(0);
  await expect(log.getByText(message)).toHaveCount(1);
  await expect(log.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
});

test("the chat creates a conversation and its thread, opened from the Execuções link, leads to the summary page, which stays linked to the chat", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Planeje minha semana de estudos");

  const log = page.getByRole("log");
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();

  // Aceita a primeira mensagem, a conversa e a thread dela existem no agents.db: o link Execuções do chat leva a lista, a thread
  // da conversa abre e leva ao resumo dela, na rota de conversa, que le so `GET /api/requests/:id`.
  await chat(page).getByRole("link", { name: "Execuções" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("list", { name: /^Threads:/ }).first().getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await page.getByRole("link", { name: "Abrir a conversa" }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/conversas/[^/]+$`));
  const conversationId = new URL(page.url()).pathname.split("/").at(-1);
  await expect(page.getByRole("heading", { name: CHAT_TITLE_ANSWER })).toBeVisible();
  await expect(page.getByText("1 turno")).toBeVisible();

  // A conversa continua no Assistente: o atalho do detalhe reabre o chat com ela carregada.
  await page.getByRole("button", { name: "Continuar a conversa de onde parou" }).click();
  await expect(log.getByText("Planeje minha semana de estudos")).toBeVisible();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();

  // A conversa nao e linha da lista de tarefas: ela esta no historico de Execucoes, e o detalhe da execucao leva a ela.
  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(page.locator(`a[href$="/conversas/${conversationId}"]`)).toHaveCount(0);
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("list", { name: /^Threads:/ }).first().getByRole("link").first().click();
  await expect(page.getByRole("link", { name: "Abrir a conversa" })).toHaveAttribute("href", `/${owner.id}/conversas/${conversationId}`);
});
