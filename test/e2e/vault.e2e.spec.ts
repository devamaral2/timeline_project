import { expect } from "@playwright/test";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

/**
 * Configurações > Vault (ADR 0066): as chaves salvas, que se removem ali. Uma chave de provedor e uma de ferramenta, salvas em Provedores,
 * aparecem com o final e a situação, que muda sozinha; aqui não há campo de salvar, e o valor nunca volta à tela.
 */
const { test } = signedInTest(__filename);

const VALID_KEY = "e2e-chave-valida-0000000000001111";
const REJECTED_KEY = "e2e-chave-recusada-0000000000002222";

test("a consulta mostra as chaves salvas em Provedores, com o final e a situação, sem deixar salvar, e remove uma", async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Vault/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Você ainda não salvou nenhuma chave.")).toBeVisible();

  // A chave de uma ferramenta é salva em Provedores, como a de um modelo.
  await page.getByRole("link", { name: "Abrir Provedores" }).click();
  await page.getByRole("list", { name: "Ferramentas dos agentes" }).getByRole("button", { name: /^Exa/ }).click();
  await page.getByLabel("Chave da Exa", { exact: true }).fill(VALID_KEY);
  await page.getByRole("button", { name: "Salvar a chave da Exa" }).click();
  await expect(page.getByRole("list", { name: "Ligados" })).toContainText("Exa", { timeout: 15_000 });
  const saved = await page.request.put(webUrl("/api/ai/vault/openai"), { headers: fromApp(), data: { value: REJECTED_KEY } });
  expect(saved.ok()).toBeTruthy();

  await page.goto(webUrl(`/${owner.id}/vault`));
  const list = page.getByRole("region", { name: /Chaves salvas/ });
  const exa = list.getByRole("listitem").filter({ hasText: "Exa" });
  await expect(exa).toContainText("termina em 1111");
  await expect(exa).toContainText("Em uso: Válida");
  const openai = list.getByRole("listitem").filter({ hasText: "OpenAI" });
  await expect(openai).toContainText("termina em 2222 · Recusada", { timeout: 15_000 });
  await expect(list.getByRole("listitem")).toHaveCount(2);

  await expect(page.locator("#conteudo input, #conteudo form")).toHaveCount(0);
  expect(await page.content()).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(REJECTED_KEY);

  await exa.getByRole("button", { name: "Remover a chave da Exa" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remover a chave" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await page.reload();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).not.toContainText("Exa");
});
