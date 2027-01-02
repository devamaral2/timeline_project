import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { connectModel } from "./connect-model";
import { AGENT_DEFAULT_ANSWER, AGENT_MODEL, AGENT_PROVIDER, FREE_REQUEST_LIMIT } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

interface OptionsBody {
  companies: { id: string; name: string; models: { id: string; name: string; connections: { provider: string; name: string; model: string }[] }[] }[];
  default: { provider: string; model: string; effort: string };
}

interface AgentsBody {
  router: { model: { provider: string; model: string } | null };
  agents: { origin: string | null; model: { provider: string; model: string; noDataCollection?: boolean } | null }[];
}

/** Os modelos que o provedor da pessoa atende, cada um com o nome da conexão (a aba dele no seletor). */
function modelsOf(options: OptionsBody) {
  return options.companies.flatMap((company) => company.models.flatMap((model) => {
    const connection = model.connections.find((item) => item.provider === AGENT_PROVIDER);
    return connection ? [{ tab: connection.name, name: model.name, id: connection.model }] : [];
  }));
}

test("o seletor do chat mostra os modelos que a pessoa alcança, marca o escolhido e trocar numa conversa não muda o padrão", async ({ page, owner }) => {
  await connectModel(page);
  const options = (await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as OptionsBody;
  const models = modelsOf(options);
  const defaultModel = models.find((item) => item.id === options.default.model);
  const alternate = models.find((item) => item.id !== options.default.model);
  expect(defaultModel, "modelo padrão nas opções").toBeTruthy();
  expect(alternate, "outro modelo do provedor").toBeTruthy();
  if (!defaultModel || !alternate) throw new Error("opções do provedor sem modelos");

  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  const textbox = chat(page).getByRole("textbox", { name: "Mensagem para a IA" });
  const log = chat(page).getByRole("log");

  await textbox.fill("primeira mensagem");
  await chat(page).getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 20_000 });

  // Na conversa já começada, o /model abre a folha (não diz mais que o modelo só muda numa conversa nova).
  await textbox.fill("/model");
  await textbox.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Escolha do modelo" });
  await expect(sheet).toBeVisible();
  // A faixa tem os favoritos e uma aba por provedor da pessoa (um computador ligado é um deles); o grátis do app fica preso nos favoritos (ADR 0068).
  const providers = new Set(options.companies.flatMap((company) => company.models.flatMap((model) => model.connections.map((item) => item.provider))));
  providers.delete("free");
  const strip = sheet.getByRole("group", { name: "Provedores", exact: true });
  await expect(strip.getByRole("button")).toHaveCount(providers.size + 1);
  await expect(strip.getByRole("link", { name: "Novo provedor" })).toHaveAttribute("href", `/${owner.id}/provedores`);

  // A folha abre na aba do modelo escolhido, a do provedor dele.
  const rowOf = (model: { tab: string; name: string }) =>
    sheet.getByRole("group", { name: model.tab, exact: true }).getByRole("button", { name: model.name, exact: true });
  const defaultButton = rowOf(defaultModel);
  const alternateButton = rowOf(alternate);
  await expect(defaultButton).toHaveAttribute("aria-pressed", "true");

  await alternateButton.click();
  await expect(alternateButton).toHaveAttribute("aria-pressed", "true");
  await expect(defaultButton).toHaveAttribute("aria-pressed", "false");
  await sheet.getByRole("button", { name: "Fechar" }).click();
  await expect(sheet).toBeHidden();

  const switched = page.waitForRequest((request) =>
    request.method() === "POST" && new URL(request.url()).pathname === "/api/requests" && request.postDataJSON()?.text === "mensagem trocada");
  await textbox.fill("mensagem trocada");
  await chat(page).getByRole("button", { name: "Enviar mensagem" }).click();
  // O pedido leva o modelo trocado, na mesma conversa.
  expect((await switched).postDataJSON()).toMatchObject({ model: { provider: AGENT_PROVIDER, model: alternate.id } });
  await expect(log.getByText("mensagem trocada")).toBeVisible();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toHaveCount(2, { timeout: 20_000 });

  // O padrão da pessoa no servidor continua o mesmo.
  const defaults = await (await page.request.get(webUrl("/api/ai/default-model"))).json();
  expect(defaults).toMatchObject({ default: { provider: AGENT_PROVIDER, model: AGENT_MODEL } });

  // Outra conversa abre no padrão, não no modelo que a conversa anterior trocou.
  await chat(page).getByRole("button", { name: "Nova conversa" }).click();
  await expect(chat(page).getByRole("heading", { name: "O que vamos fazer?" })).toBeVisible();
  await textbox.fill("/model");
  await textbox.press("Enter");
  await expect(sheet).toBeVisible();
  await expect(defaultButton).toHaveAttribute("aria-pressed", "true");
  await expect(alternateButton).toHaveAttribute("aria-pressed", "false");

  // O "+ Novo provedor" abre a página, com a folha e o chat fora da frente dela.
  await strip.getByRole("link", { name: "Novo provedor" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/provedores`));
  await expect(sheet).toBeHidden();
  await expect(chat(page)).toBeHidden();
  await expect(page.getByRole("heading", { name: "Provedores", level: 1 })).toBeVisible();
});

test("o menu do seletor grava o modelo de um agente e o do roteador no servidor", { tag: "@mobile" }, async ({ page, owner }) => {
  await connectModel(page);
  const options = (await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as OptionsBody;
  const model = modelsOf(options).find((item) => item.id !== options.default.model);
  if (!model) throw new Error("opções do provedor sem modelos");
  const agents = async () => (await (await page.request.get(webUrl("/api/ai/agents"))).json()) as AgentsBody;
  const programmerChoice = async () => (await agents()).agents.find((agent) => agent.origin === "programmer")?.model;
  const programmer = async () => (await programmerChoice())?.model;

  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  const textbox = chat(page).getByRole("textbox", { name: "Mensagem para a IA" });
  await textbox.fill("/model");
  await textbox.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Escolha do modelo" });
  const switchTo = async (name: string) => {
    await sheet.getByRole("button", { name: /^Trocar o agente/ }).click();
    await sheet.getByRole("menuitemradio", { name: new RegExp(`^${name}:`) }).click();
  };
  const row = sheet.getByRole("group", { name: model.tab, exact: true }).getByRole("button", { name: model.name, exact: true });
  const openTab = () => sheet.getByRole("group", { name: "Provedores", exact: true }).getByRole("button", { name: new RegExp(`^${model.tab},`) }).click();

  await switchTo("Programador");
  await expect(sheet.getByRole("heading", { level: 2 })).toHaveText("Modelo do programador");
  await openTab();
  await row.click();
  await expect.poll(programmer).toBe(model.id);
  const refusal = sheet.getByRole("switch", { name: /^Não coletar meus dados/ });
  await refusal.click();
  await expect(refusal).toBeChecked();
  await expect.poll(async () => (await programmerChoice())?.noDataCollection).toBe(true);

  await switchTo("Roteador");
  await openTab();
  await row.click();
  await expect.poll(async () => (await agents()).router.model?.model).toBe(model.id);
  await sheet.getByRole("button", { name: "Modelo do app" }).click();
  await expect.poll(async () => (await agents()).router.model).toBeNull();

  await switchTo("Programador");
  await sheet.getByRole("button", { name: "Igual à conversa" }).click();
  await expect.poll(programmer).toBeUndefined();

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(textbox).toBeFocused();
});

test("sem provedor ligado o chat explica e leva a Provedores", async ({ otherPage, other }) => {
  // A outra pessoa do arquivo não tem chave: as opções são dela, não as do dono conectado no outro teste. Com o uso grátis
  // (spec #436) ela ainda conversa no modelo do app; o aviso de "sem provedor" só vale depois de gastar o total.
  await sendChatMessage(otherPage, other.id, "primeira mensagem sem chave");
  await expect(chat(otherPage).getByRole("log").getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 25_000 });
  for (let used = 1; used < FREE_REQUEST_LIMIT; used += 1) {
    await chat(otherPage).getByRole("textbox", { name: "Mensagem para a IA" }).fill(`mensagem ${used + 1} sem chave`);
    await chat(otherPage).getByRole("button", { name: "Enviar mensagem" }).click();
    await expect(chat(otherPage).getByRole("log").getByText(AGENT_DEFAULT_ANSWER)).toHaveCount(used + 1, { timeout: 25_000 });
  }
  await otherPage.goto(webUrl(`/${other.id}`));
  await otherPage.getByRole("button", { name: "Buscar e criar" }).click();
  const otherChat = chat(otherPage);
  await expect(otherChat.getByText(/nenhum provedor está ligado/)).toBeVisible({ timeout: 15_000 });
  const link = otherChat.getByRole("link", { name: "Abrir Configurações" });
  await expect(link).toHaveAttribute("href", `/${other.id}/provedores`);

  let posts = 0;
  otherPage.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/requests") posts += 1;
  });
  const textbox = otherChat.getByRole("textbox", { name: "Mensagem para a IA" });
  await textbox.fill("/model");
  await textbox.press("Enter");
  await expect(textbox).toHaveValue("");
  await otherPage.waitForTimeout(300);
  expect(posts).toBe(0);

  await link.click();
  await expect(otherPage).toHaveURL(webUrl(`/${other.id}/provedores`));
});
