import { expect, type Page } from "@playwright/test";
import { sendChatMessage } from "./chat";
import { AGENT_MODEL } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * Configurações > Modelos e agentes (spec #509, ticket #517): buscar um serviço, ligar colando a chave no Vault, ver o
 * modelo em uso, trocar o modelo padrão, mandar uma mensagem e remover a chave vendo o aviso, tudo pelo teclado.
 */
const { test } = signedInTest(__filename);

const VALID_KEY = "e2e-provedor-valido-0000000000001111";

/** O aviso ao leitor de tela desta página. */
const announcement = (page: Page) => page.locator("#conteudo").getByRole("status");

test("buscar, ligar um serviço, trocar o modelo padrão, mandar uma mensagem e remover a chave", async ({ page, owner }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  const stored = () => page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));

  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Modelos e agentes/ }).focus();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { level: 1, name: "Modelos e agentes" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Para ligar" }).getByRole("listitem").first()).toBeVisible();

  // O único resultado abre sozinho; a chave é colada pelo teclado.
  const search = page.getByRole("searchbox", { name: "Buscar serviço" });
  await search.focus();
  await page.keyboard.type("OpenRouter");
  const results = page.getByRole("list", { name: "Resultados" });
  await results.getByRole("button", { name: "Colar a chave do OpenRouter" }).focus();
  await page.keyboard.press("Enter");
  const field = page.getByLabel("Chave do OpenRouter", { exact: true });
  await expect(field).toBeFocused();
  await page.keyboard.type(VALID_KEY);
  expect(await stored()).not.toContain(VALID_KEY);
  await page.keyboard.press("Tab");
  await expect(results.getByRole("button", { name: "Ligar" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(announcement(page)).toHaveText("OpenRouter ligada.", { timeout: 15_000 });
  await expect(field).toBeHidden();
  await expect(results).toContainText("Termina em 1111");

  // A chave não foi para o endereço, o armazenamento nem o log; a tela não a mostra depois de salva.
  expect(page.url()).not.toContain(VALID_KEY);
  expect(await stored()).not.toContain(VALID_KEY);
  expect(logs.join("\n")).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(VALID_KEY);

  await search.focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("list", { name: "Ligados" })).toContainText("OpenRouter");
  const card = page.getByRole("region", { name: "Em uso agora" });
  await expect(card).toContainText("Pelo OpenRouter", { timeout: 15_000 });

  // Trocar o modelo padrão no seletor.
  // O seletor mostra o nome do catalogo por empresa, que nao e o do provedor.
  const options = (await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as {
    companies: { models: { name: string; connections: { provider: string; model: string }[] }[] }[];
  };
  const modelName = options.companies
    .flatMap((company) => company.models)
    .find((model) => model.connections.some((connection) => connection.provider === "openrouter" && connection.model === AGENT_MODEL))!.name;
  await page.getByRole("button", { name: "Trocar o modelo em uso" }).focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Escolha do modelo" });
  await sheet.getByRole("searchbox").fill(modelName);
  await sheet.getByRole("button", { name: modelName, exact: true }).click();
  await sheet.getByRole("button", { name: "Fechar" }).click();
  await expect(announcement(page)).toContainText("Modelo padrão salvo:");
  await expect(card).toContainText(modelName);

  // Mandar uma mensagem: o chat usa o modelo padrão escolhido e o modelo simulado responde.
  await sendChatMessage(page, owner.id, "Qual é o meu treino de hoje?");
  const log = page.getByRole("log");
  await expect(log.getByText("Qual é o meu treino de hoje?")).toBeVisible();
  await expect(log.getByText("Seu treino de hoje é corrida leve de 30 minutos.")).toBeVisible({ timeout: 25_000 });

  // Remover a chave com confirmação pelo teclado: o cartão avisa que o padrão ficou sem chave.
  await page.goto(webUrl(`/${owner.id}/modelos-e-agentes`));
  await page.getByRole("list", { name: "Ligados" }).getByRole("button", { name: /^OpenRouter/ }).click();
  await page.getByRole("button", { name: "Remover a chave do OpenRouter" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Remover a chave" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(announcement(page)).toHaveText("Chave do OpenRouter removida.");
  await expect(page.getByRole("list", { name: "Ligados" })).toBeHidden();
  await expect(card).toContainText("está sem chave");
  expect(await page.content()).not.toContain(VALID_KEY);
});
