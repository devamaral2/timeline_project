import type { Page } from "@playwright/test";

// Apoio dos cenarios do chat da IA. As respostas e as falhas simuladas vem de `model-mocks.mjs`.

/** O painel "Buscar e criar" (o chat da IA). */
export const chat = (page: Page) => page.getByRole("dialog", { name: "Buscar e criar" });

/** A linha de status do chat (o passo atual do agente, ou a falha). */
export const chatStatus = (page: Page) => chat(page).getByRole("status");

/** Abre a agenda, abre o chat e envia a mensagem. */
export async function sendChatMessage(page: Page, userId: string, text: string) {
  await page.goto(`${process.env.E2E_WEB_URL}/${userId}`);
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("textbox", { name: "Mensagem para a IA" }).fill(text);
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
}
