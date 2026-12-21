import { expect, type Page } from "@playwright/test";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * Configurações > Vault (ADR 0066, ticket #473), só pelo teclado: salvar uma chave, ver "Conferindo…" virar "Válida"
 * sozinha, trocar por uma recusada vendo a anterior continuar valendo, e apagar com confirmação. O valor digitado não
 * vai para o endereço, o armazenamento do navegador nem o log, e o campo é limpo depois do envio.
 */
const { test } = signedInTest(__filename);

const VALID_KEY = "e2e-chave-valida-0000000000001111";
const REJECTED_KEY = "e2e-chave-recusada-0000000000002222";

/** O aviso ao leitor de tela desta tela (o shell tem outro `status`, vazio). */
const announcement = (page: Page) => page.getByRole("region", { name: "Resumo do vault" }).getByRole("status");

test("salvar, ver conferindo virar válida, trocar por recusada mantendo a anterior e apagar, só pelo teclado", async ({ page, owner }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));

  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Vault/ }).focus();
  await page.keyboard.press("Enter");

  await expect(page.getByText("Você ainda não salvou nenhuma chave.", { exact: false })).toBeVisible();
  const openai = page.getByRole("region", { name: "Serviços" }).getByRole("listitem").filter({ hasText: "OpenAI" });

  // Salvar pelo teclado: o Tab vai do campo ao botão, que recebe Enter.
  const field = openai.getByLabel("Nova chave de OpenAI");
  await field.focus();
  await page.keyboard.type(VALID_KEY);
  await page.keyboard.press("Tab");
  const save = openai.getByRole("button", { name: "Salvar chave de OpenAI" });
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(field).toHaveValue("");
  await expect(openai).toContainText("Nova chave: termina em 1111 · Conferindo…");
  await expect(announcement(page)).toContainText("Chave de OpenAI salva. Conferindo…");
  await expect(openai).toContainText("Em uso: Válida", { timeout: 15_000 });
  await expect(openai).toContainText("termina em 1111");
  await expect(announcement(page)).toContainText("OpenAI: chave válida");

  // O valor não foi para o endereço, o armazenamento nem o log; o conteúdo não mostra a chave inteira.
  expect(page.url()).not.toContain(VALID_KEY);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(VALID_KEY);
  expect(logs.join("\n")).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(VALID_KEY);

  // Trocar pela recusada: a anterior continua em uso enquanto a nova confere e continua depois de recusada.
  await expect(openai.getByRole("button", { name: "Trocar chave de OpenAI" })).toBeVisible();
  await field.focus();
  await page.keyboard.type(REJECTED_KEY);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");

  await expect(field).toHaveValue("");
  await expect(openai).toContainText("Nova chave: termina em 2222 · Conferindo…");
  await expect(openai).toContainText("A chave anterior continua valendo até a nova ser aceita.");
  await expect(openai).toContainText("termina em 1111");
  await expect(openai).toContainText("Em uso: Válida");
  await expect(openai).toContainText("Nova chave: termina em 2222 · Recusada", { timeout: 15_000 });
  await expect(openai).toContainText("A chave nova foi recusada. A chave anterior continua valendo.");
  await expect(openai).toContainText("termina em 1111");
  await expect(openai).toContainText("Em uso: Válida");
  await expect(announcement(page)).toContainText("a chave nova foi recusada");

  expect(page.url()).not.toContain(REJECTED_KEY);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(REJECTED_KEY);
  expect(logs.join("\n")).not.toContain(REJECTED_KEY);
  expect(await page.content()).not.toContain(REJECTED_KEY);

  // Apagar com confirmação: o foco vai a Cancelar, e Shift+Tab chega a Apagar agora.
  await openai.getByRole("button", { name: "Apagar chave de OpenAI" }).focus();
  await page.keyboard.press("Enter");
  await expect(openai.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(openai.getByRole("button", { name: "Apagar agora" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(announcement(page)).toHaveText("Chave de OpenAI apagada");
  await expect(page.getByText("Você ainda não salvou nenhuma chave.", { exact: false })).toBeVisible();
  await expect(openai).not.toContainText("termina em");
  expect(await page.content()).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(REJECTED_KEY);
});
