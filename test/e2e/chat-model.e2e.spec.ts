import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { connectModel } from "./connect-model";
import { AGENT_DEFAULT_ANSWER, AGENT_MODEL, AGENT_PROVIDER, FREE_REQUEST_LIMIT } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

interface OptionsBody {
  providers: { id: string; name: string; models: { id: string; name: string }[] }[];
  default: { provider: string; model: string; effort: string };
}

test("o seletor do chat mostra só o provedor da pessoa, marca o padrão e trocar numa conversa não muda o padrão", async ({ page, owner }) => {
  await connectModel(page);
  const options = (await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as OptionsBody;
  const provider = options.providers.find((item) => item.id === AGENT_PROVIDER);
  const defaultModel = provider?.models.find((item) => item.id === options.default.model);
  const alternate = provider?.models.find((item) => item.id !== options.default.model);
  expect(provider, "provedor ligado nas opções").toBeTruthy();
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
  // Só o provedor da pessoa, o modelo grátis do app (enquanto sobrar saldo, spec #436) e os favoritos; nenhum outro provedor do catálogo.
  await expect(sheet.locator("[data-model-tab]")).toHaveCount(3);
  await expect(sheet.locator("[data-model-tab]").nth(1)).toHaveAttribute("aria-label", provider.name);

  const defaultButton = sheet.getByRole("button", { name: defaultModel.name, exact: true });
  const alternateButton = sheet.getByRole("button", { name: alternate.name, exact: true });
  await expect(defaultButton).toHaveAttribute("aria-pressed", "true");
  await expect(defaultButton.locator("..").getByText("Padrão")).toBeVisible();

  await alternateButton.click();
  await expect(alternateButton).toHaveAttribute("aria-pressed", "true");
  // Trocar na conversa não move a marca do padrão.
  await expect(defaultButton.locator("..").getByText("Padrão")).toBeVisible();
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
});

test("sem provedor ligado o chat explica e leva a Configurações, na tela de Provedores", async ({ otherPage, other }) => {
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
