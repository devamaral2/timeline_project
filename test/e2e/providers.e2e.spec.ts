import { expect, type Page } from "@playwright/test";
import { sendChatMessage } from "./chat";
import { AGENT_MODEL } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * Configurações > Provedores (spec #509, ticket #517): buscar um serviço, colar a chave no campo da linha, trocar uma
 * chave por outra recusada, mandar uma mensagem e remover a chave, tudo pelo teclado. O modelo padrão se vê e se troca em Agentes.
 */
const { test } = signedInTest(__filename);

const VALID_KEY = "e2e-provedor-valido-0000000000001111";
const REJECTED_KEY = "e2e-provedor-recusado-0000000000002222";

/** O aviso ao leitor de tela desta página. */
const announcement = (page: Page) => page.locator("#conteudo").getByRole("status");

test("buscar, ligar um serviço, trocar o modelo padrão, mandar uma mensagem e remover a chave", async ({ page, owner }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  const stored = () => page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));

  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Provedores/ }).focus();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { level: 1, name: "Provedores" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Para ligar" }).getByRole("listitem").first()).toBeVisible();

  // O único resultado abre sozinho; a chave é colada pelo teclado.
  const search = page.getByRole("searchbox", { name: "Buscar serviço" });
  await search.focus();
  await page.keyboard.type("OpenRouter");
  const results = page.getByRole("list", { name: "Resultados" });
  const field = page.getByLabel("Chave do OpenRouter", { exact: true });
  await field.focus();
  await page.keyboard.type(VALID_KEY);
  expect(await stored()).not.toContain(VALID_KEY);
  await page.keyboard.press("Tab");
  await expect(results.getByRole("button", { name: "Salvar a chave do OpenRouter" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(announcement(page)).toHaveText("OpenRouter ligada.", { timeout: 15_000 });
  await expect(results).toContainText("Termina em 1111");
  // O campo segue na linha, vazio, para trocar a chave.
  const swap = page.getByLabel("Nova chave do OpenRouter", { exact: true });
  await expect(swap).toHaveValue("");

  // Trocar por uma recusada: a anterior continua valendo.
  await swap.focus();
  await page.keyboard.type(REJECTED_KEY);
  await page.keyboard.press("Enter");
  await expect(announcement(page)).toHaveText("OpenRouter: chave recusada.", { timeout: 15_000 });
  await expect(results).toContainText("O serviço recusou a chave nova. A anterior continua valendo.");
  await expect(swap).toHaveValue("");

  // A chave não foi para o endereço, o armazenamento nem o log; a tela não a mostra depois de salva.
  expect(page.url()).not.toContain(VALID_KEY);
  expect(await stored()).not.toContain(VALID_KEY);
  expect(logs.join("\n")).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(VALID_KEY);
  expect(await page.content()).not.toContain(REJECTED_KEY);

  await search.focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("list", { name: "Ligados" })).toContainText("OpenRouter");

  // O modelo padrão é o do primeiro serviço ligado, e fica em Agentes.
  await page.goto(webUrl(`/${owner.id}/agentes`));
  const card = page.getByRole("region", { name: "Modelo padrão" });
  await expect(card).toContainText("Pelo OpenRouter", { timeout: 15_000 });

  // Trocar o modelo padrão no seletor.
  // O seletor mostra o nome do catalogo por empresa, que nao e o do provedor.
  const options = (await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as {
    companies: { models: { name: string; connections: { provider: string; model: string }[] }[] }[];
  };
  const modelName = options.companies
    .flatMap((company) => company.models)
    .find((model) => model.connections.some((connection) => connection.provider === "openrouter" && connection.model === AGENT_MODEL))!.name;
  await page.getByRole("button", { name: "Trocar o modelo padrão" }).focus();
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

  // Remover a chave com confirmação pelo teclado: o cartão de Agentes avisa que o padrão ficou sem chave.
  await page.goto(webUrl(`/${owner.id}/provedores`));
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
  expect(await page.content()).not.toContain(VALID_KEY);
  await page.goto(webUrl(`/${owner.id}/agentes`));
  await expect(card).toContainText("está sem chave");
});
