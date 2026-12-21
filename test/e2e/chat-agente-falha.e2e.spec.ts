import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { AGENT_DEFAULT_ANSWER } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename, { model: true });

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

test("the chat creates a conversation and its thread, opened from the Execuções link, reopens the conversation in the chat", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Planeje minha semana de estudos");

  const log = page.getByRole("log");
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();

  // Aceita a primeira mensagem, a conversa e a thread dela existem no agents.db: o link Execuções do chat leva a lista, a thread
  // da conversa abre e reabre a conversa no chat.
  await chat(page).getByRole("link", { name: "Execuções" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("list", { name: /^Threads:/ }).first().getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  // O atalho e um link para a conversa da propria thread (que abre o chat), nunca para a antiga pagina de resumo `/conversas/`.
  await expect(page.getByRole("link", { name: "Abrir a conversa" })).toHaveAttribute("href", new RegExp(`/${owner.id}/execucoes/threads/[^/]+/conversa`));
  await page.getByRole("link", { name: "Abrir a conversa" }).click();
  await expect(log.getByText("Planeje minha semana de estudos")).toBeVisible();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();

  // A conversa nao e linha da lista de tarefas: ela esta no historico de Execucoes e nao tem pagina de resumo.
  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(page.locator(`a[href*="/conversas/"]`)).toHaveCount(0);
});
