import { expect, type Page } from "@playwright/test";
import { sendChatMessage } from "./chat";
import { AGENT_MODEL } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * Configurações > Provedores (spec #434, ticket #482): buscar, ligar um provedor colando a chave no Vault, ver "Válida",
 * escolher o modelo padrão, mandar uma mensagem e apagar a chave vendo o aviso do padrão sem chave.
 */
const { test } = signedInTest(__filename);

const VALID_KEY = "e2e-provedor-valido-0000000000001111";

/** O aviso ao leitor de tela desta tela (o shell tem outro `status`, vazio). */
const announcement = (page: Page) => page.getByRole("region", { name: "Resumo dos provedores" }).getByRole("status");

test("buscar, ligar um provedor, ver válida, escolher o padrão, mandar uma mensagem, apagar a chave e ver o aviso", async ({ page, owner }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));

  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Provedores/ }).focus();
  await page.keyboard.press("Enter");

  const providers = page.getByRole("region", { name: "Provedores" });
  await expect(providers.getByRole("listitem").first()).toBeVisible();

  // Buscar pelo nome do provedor e ligar colando a chave.
  const search = page.getByLabel("Buscar provedor");
  await search.focus();
  await page.keyboard.type("OpenRouter");
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(VALID_KEY);

  const openrouter = providers.getByRole("listitem").filter({ hasText: "OpenRouter" });
  await expect(openrouter).toBeVisible();
  const field = openrouter.getByLabel("Nova chave de OpenRouter");
  await field.focus();
  await page.keyboard.type(VALID_KEY);
  await page.keyboard.press("Tab");
  const save = openrouter.getByRole("button", { name: "Salvar chave de OpenRouter" });
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(field).toHaveValue("");
  await expect(openrouter).toContainText("Nova chave: termina em 1111 · Conferindo…");
  await expect(announcement(page)).toContainText("Chave de OpenRouter salva. Conferindo…");
  await expect(openrouter).toContainText("Em uso: Válida", { timeout: 15_000 });
  await expect(openrouter).toContainText("termina em 1111");
  await expect(announcement(page)).toContainText("OpenRouter: chave válida");

  // A chave não foi para o endereço, o armazenamento nem o log; a tela não a mostra depois de salva.
  expect(page.url()).not.toContain(VALID_KEY);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(VALID_KEY);
  expect(logs.join("\n")).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(VALID_KEY);

  // Escolher o modelo padrão entre os que o provedor ligado oferece.
  const defaultRegion = page.getByRole("region", { name: "Modelo padrão" });
  const selection = page.getByLabel("Escolher o modelo padrão");
  await selection.selectOption(`openrouter::${AGENT_MODEL}`);
  const effort = page.getByLabel("Esforço");
  if ((await effort.count()) > 0) {
    const medium = effort.getByRole("option", { name: "Médio" });
    if ((await medium.count()) > 0) await effort.selectOption("medium");
  }
  await page.getByRole("button", { name: "Salvar modelo padrão" }).click();
  await expect(announcement(page)).toContainText("Modelo padrão salvo:");
  await expect(defaultRegion).toContainText("Em uso:");
  await expect(selection).toHaveValue(`openrouter::${AGENT_MODEL}`);

  // Mandar uma mensagem: o chat usa o modelo padrão escolhido e o modelo simulado responde.
  await sendChatMessage(page, owner.id, "Qual é o meu treino de hoje?");
  const log = page.getByRole("log");
  await expect(log.getByText("Qual é o meu treino de hoje?")).toBeVisible();
  await expect(log.getByText("Seu treino de hoje é corrida leve de 30 minutos.")).toBeVisible({ timeout: 25_000 });

  // Apagar a chave com confirmação pelo teclado: o padrão fica marcado como sem chave, com o que fazer.
  await page.goto(webUrl(`/${owner.id}/provedores`));
  await expect(providers.getByRole("listitem").first()).toBeVisible();
  const again = providers.getByRole("listitem").filter({ hasText: "OpenRouter" });
  await again.getByRole("button", { name: "Apagar chave de OpenRouter" }).focus();
  await page.keyboard.press("Enter");
  await expect(again.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(again.getByRole("button", { name: "Apagar agora" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(announcement(page)).toContainText("Chave de OpenRouter apagada");
  await expect(again).not.toContainText("Em uso: Válida");
  const after = page.getByRole("region", { name: "Modelo padrão" });
  await expect(after).toContainText("Sem chave");
  await expect(after).toContainText("Falta a chave do provedor OpenRouter");
  await expect(after).toContainText("escolha outro modelo padrão");
  expect(await page.content()).not.toContain(VALID_KEY);
});
