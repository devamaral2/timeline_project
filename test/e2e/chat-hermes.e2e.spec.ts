import { expect, type Page } from "@playwright/test";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

// As respostas vem de `model-mocks.mjs` (a palavra de falha e as respostas fixas estao descritas la).
const chatStatus = (page: Page) => page.getByRole("dialog", { name: "Buscar e criar" }).getByRole("status");

async function sendChatMessage(page: Page, userId: string, text: string) {
  await page.goto(`${process.env.E2E_WEB_URL}/${userId}`);
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("textbox", { name: "Mensagem para a IA" }).fill(text);
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
}

test("a message sent in the chat shows the current step while the agent works and then the final answer", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Qual é o meu treino de hoje?");

  const log = page.getByRole("log");
  await expect(log.getByText("Qual é o meu treino de hoje?")).toBeVisible();
  // Enquanto o Hermes trabalha, a linha de status diz o passo em que ele esta e a resposta ainda nao existe.
  await expect(chatStatus(page)).toHaveText("Pesquisou na web…");
  await expect(log.getByText("Seu treino de hoje é corrida leve de 30 minutos.")).toHaveCount(0);

  await expect(log.getByText("Seu treino de hoje é corrida leve de 30 minutos.")).toBeVisible();
  // Terminado o trabalho, a linha de status esvazia.
  await expect(chatStatus(page)).toBeEmpty();
});

test("a message with the failure word makes the simulated model fail and the chat shows the error", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Pesquise algo simularfalha");

  await expect(page.getByRole("log").getByText("Pesquise algo simularfalha")).toBeVisible();
  await expect(chatStatus(page)).toHaveText("Não deu certo");
  await expect(page.getByRole("log").getByText("Resposta simulada do Hermes.")).toHaveCount(0);
});
