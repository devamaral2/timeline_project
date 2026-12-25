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
  const card = page.getByRole("region", { name: "Modelo padrão" });

  // Conta nova: nenhuma chave, e o total inteiro à disposição, dito em Agentes.
  expect(await usage()).toMatchObject({ status: "limited", used: 0, limit: FREE_REQUEST_LIMIT, remaining: FREE_REQUEST_LIMIT });
  await page.goto(webUrl(`/${owner.id}/agentes`));
  await expect(card).toContainText("DeepSeek Flash");
  await expect(card).toContainText("Pelo app");
  await expect(page.getByText(`Restam ${FREE_REQUEST_LIMIT} de ${FREE_REQUEST_LIMIT} pedidos grátis.`)).toBeVisible();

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

  // Lê o aviso: o cartão diz que acabou e leva a Provedores, onde a pessoa salva a própria chave.
  await page.goto(webUrl(`/${owner.id}/agentes`));
  await expect(card).toContainText(`Os seus ${FREE_REQUEST_LIMIT} pedidos grátis acabaram`);
  await expect(card).toContainText("Ligue um serviço em Provedores para continuar.");
  await card.getByRole("link", { name: "Provedores" }).click();

  // Salva a própria chave: ela vira o padrão (o primeiro serviço ligado) e o app continua respondendo.
  await page.getByRole("list", { name: "Para ligar" }).getByRole("button", { name: /^OpenRouter/ }).click();
  await page.getByLabel("Chave do OpenRouter", { exact: true }).fill(VALID_KEY);
  await page.getByRole("button", { name: "Salvar a chave do OpenRouter" }).click();
  await expect(page.getByRole("list", { name: "Ligados" })).toContainText("OpenRouter", { timeout: 20_000 });
  await page.goto(webUrl(`/${owner.id}/agentes`));
  await expect(card).toContainText("Pelo OpenRouter", { timeout: 15_000 });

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
    companies: { models: { connections: { provider: string; model: string }[] }[] }[];
    default: { provider: string };
    free?: { status: string; remaining?: number };
  };
  expect(options.default.provider).toBe("openrouter");
  const connections = options.companies.flatMap((company) => company.models.flatMap((model) => model.connections));
  expect([...new Set(connections.map((connection) => connection.provider))].sort()).toEqual(["free", "openrouter"]);
  expect(connections.find((connection) => connection.provider === "free")?.model).toBe(FREE_MODEL);
  expect(options.free).toMatchObject({ status: "limited", remaining: FREE_REQUEST_LIMIT - 1 });

  await page.goto(webUrl(`/${other.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  const textbox = chat(page).getByRole("textbox", { name: "Mensagem para a IA" });
  await textbox.fill("/model");
  await textbox.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Escolha do modelo" });
  await expect(sheet).toBeVisible();
  // O seletor abre na aba do modelo em uso (OpenRouter); o grátis fica preso nos favoritos.
  await sheet.getByRole("group", { name: "Provedores" }).getByRole("button", { name: /^Favoritos/ }).click();
  await expect(sheet.getByRole("group", { name: "Favoritos", exact: true }).locator("[data-model-free]")).toHaveText("resta 1");
});
