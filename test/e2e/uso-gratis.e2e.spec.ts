import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { connectModel } from "./connect-model";
import { AGENT_DEFAULT_ANSWER, FREE_MODEL, FREE_REQUEST_LIMIT } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * O uso grátis na tela (spec #436, ticket #493): quem acaba de criar a conta conversa no modelo do app, vê quantos pedidos
 * usou e quantos restam, lê o aviso quando o total acaba, salva a própria chave e continua. O total do e2e é
 * `FREE_REQUEST_LIMIT`; a chave e o modelo do app são simulados por `model-mocks.mjs`.
 */
const { test } = signedInTest(__filename);

const VALID_KEY = "e2e-provedor-valido-0000000000001111";

interface FreeUsage {
  status: "limited" | "unlimited" | "off";
  used?: number;
  limit?: number;
  remaining?: number;
}

test("conta nova usa, esgota, lê o aviso, salva a própria chave e continua", async ({ page, owner }) => {
  const usage = async () => (await (await page.request.get(webUrl("/api/ai/free-usage"))).json()) as FreeUsage;
  const providers = page.getByRole("region", { name: "Provedores" });
  const free = page.getByRole("region", { name: "Uso grátis" });

  // Conta nova: nenhuma chave, e o total inteiro à disposição, dito na tela de Provedores.
  expect(await usage()).toMatchObject({ status: "limited", used: 0, limit: FREE_REQUEST_LIMIT, remaining: FREE_REQUEST_LIMIT });
  await page.goto(webUrl(`/${owner.id}/provedores`));
  await expect(free).toContainText(`Você usou 0 de ${FREE_REQUEST_LIMIT} pedidos grátis. Restam ${FREE_REQUEST_LIMIT}.`);

  // Usa: cada mensagem ao agente conta um pedido, no modelo grátis, sem a pessoa ter escolhido nada.
  await sendChatMessage(page, owner.id, "primeira mensagem sem chave");
  const log = chat(page).getByRole("log");
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 25_000 });
  const textbox = chat(page).getByRole("textbox", { name: "Mensagem para a IA" });
  await textbox.fill("segunda mensagem sem chave");
  await chat(page).getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toHaveCount(2, { timeout: 25_000 });
  await expect.poll(async () => (await usage()).used, { timeout: 15_000 }).toBe(FREE_REQUEST_LIMIT);

  // Esgota: sem saldo e sem provedor o campo avisa, e a mensagem seguinte é recusada com o motivo e o atalho.
  await expect(chat(page).locator("[data-model-off]")).toContainText(`Você já usou os seus ${FREE_REQUEST_LIMIT} pedidos grátis`, { timeout: 15_000 });
  await textbox.fill("terceira mensagem sem saldo");
  await chat(page).getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(log.getByText(new RegExp(`Você já usou os seus ${FREE_REQUEST_LIMIT} pedidos grátis. Salve a chave`))).toBeVisible({ timeout: 15_000 });
  await expect(log.getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", `/${owner.id}/provedores`);
  await expect(log.getByText(/free_limit_reached/)).toHaveCount(0);
  expect(await usage()).toMatchObject({ status: "limited", used: FREE_REQUEST_LIMIT, remaining: 0 });

  // Lê o aviso: a tela de Provedores diz que acabou e leva à lista, onde se liga a própria chave.
  await page.goto(webUrl(`/${owner.id}/provedores`));
  await expect(free).toContainText("Esgotado");
  await expect(free.getByRole("alert")).toContainText(`Você usou os seus ${FREE_REQUEST_LIMIT} pedidos grátis. Salve a chave de um provedor abaixo para continuar.`);

  // Salva a própria chave: ela vira o padrão (o primeiro provedor ligado) e o app continua respondendo.
  const openrouter = providers.getByRole("listitem").filter({ hasText: "OpenRouter" });
  await expect(openrouter).toBeVisible();
  await openrouter.getByLabel("Nova chave de OpenRouter").fill(VALID_KEY);
  await openrouter.getByRole("button", { name: "Salvar chave de OpenRouter" }).click();
  await expect(openrouter).toContainText("Em uso: Válida", { timeout: 20_000 });
  await expect(page.getByRole("region", { name: "Modelo padrão" })).toContainText("Em uso:", { timeout: 15_000 });

  await sendChatMessage(page, owner.id, "mensagem com a minha chave");
  await expect(chat(page).getByRole("log").getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 25_000 });
  // A chave da pessoa não gasta o total grátis, que continua dito como esgotado.
  expect(await usage()).toMatchObject({ status: "limited", used: FREE_REQUEST_LIMIT, remaining: 0 });
});

test("com a chave salva, ela é o padrão e o grátis segue no seletor enquanto sobrar saldo", async ({ otherPage: page, other }) => {
  const usage = async () => (await (await page.request.get(webUrl("/api/ai/free-usage"))).json()) as FreeUsage;

  // Um pedido grátis, ainda sem chave.
  await sendChatMessage(page, other.id, "uma mensagem antes da chave");
  const log = chat(page).getByRole("log");
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 25_000 });
  await expect.poll(async () => (await usage()).remaining, { timeout: 15_000 }).toBe(FREE_REQUEST_LIMIT - 1);

  // Salva a chave: o padrão da pessoa passa a ser o provedor dela, e o grátis continua oferecido, com o que resta.
  await connectModel(page);
  const options = (await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as {
    providers: { id: string; models: { id: string }[] }[];
    default: { provider: string };
    free?: { status: string; remaining?: number };
  };
  expect(options.default.provider).toBe("openrouter");
  expect(options.providers.map((provider) => provider.id)).toEqual(["openrouter", "free"]);
  expect(options.providers.find((provider) => provider.id === "free")?.models[0]?.id).toBe(FREE_MODEL);
  expect(options.free).toMatchObject({ status: "limited", remaining: FREE_REQUEST_LIMIT - 1 });

  await page.goto(webUrl(`/${other.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  const textbox = chat(page).getByRole("textbox", { name: "Mensagem para a IA" });
  await textbox.fill("/model");
  await textbox.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Escolha do modelo" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Grátis", exact: true }).click();
  await expect(sheet.locator("[data-model-free]")).toHaveText("resta 1");
});
