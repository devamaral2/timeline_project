import { expect, type Browser, type Page } from "@playwright/test";
import { blockExternalBrowserRequests } from "./browser-network";
import { createTaskThroughApi, readTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";
import { todayInTimeline } from "./timeline-day";

const { test } = signedInTest(__filename);

const INVALID_LINK_MESSAGE = "Este link não vale mais. Peça um novo a quem o enviou.";

/** Uma tarefa de hoje (12:00 em São Paulo), com título único que nunca pode vazar para quem não tem o link. */
async function createTaskForToday(page: Page, label: string): Promise<string> {
  return (await createTodayTask(page, label)).title;
}

async function createTodayTask(page: Page, label: string): Promise<{ title: string; id: string }> {
  const title = `${label} ${Date.now()}`;
  const id = await createTaskThroughApi(page, { name: title, startedAt: `${todayInTimeline()}T15:00:00Z`, estimatedFinishAt: `${todayInTimeline()}T16:00:00Z` });
  return { title, id };
}

/** A linha da agenda com a tarefa (o link do titulo mora no cabecalho dela). */
function agendaRow(page: Page, title: string) {
  return page.getByRole("article").filter({ has: page.getByRole("link", { name: title }) });
}

function settings(page: Page) {
  return page.getByRole("region", { name: "Link da agenda" });
}

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await expect(settings(page)).toBeVisible();
}

/** Gera o link pela tela de Configurações, como o dono faria, e devolve o endereço mostrado (só aparece nessa hora). */
async function generateLinkThroughSettings(page: Page, userId: string): Promise<string> {
  await page.goto(webUrl(`/${userId}`));
  await openSettings(page);
  // Os cenários do arquivo dividem o usuário: se um link anterior está ativo, o botão vira "Gerar novo link (...)".
  await settings(page).getByRole("button", { name: /^Gerar (novo )?link/ }).click();
  const address = settings(page).getByRole("textbox", { name: "Endereço do link da agenda" });
  await expect(address).toBeVisible();
  return address.inputValue();
}

async function revokeLinkThroughSettings(page: Page, userId: string) {
  await page.goto(webUrl(`/${userId}`));
  await openSettings(page);
  await expect(settings(page).getByText(/Há um link ativo, gerado em/)).toBeVisible();
  await settings(page).getByRole("button", { name: "Desativar link" }).click();
  await expect(settings(page).getByRole("button", { name: "Gerar link" })).toBeVisible();
  await expect(settings(page).getByText(/Há um link ativo/)).toHaveCount(0);
}

/**
 * Um navegador sem sessão nenhuma, que só alcança a origem do app. O link pode apontar para outro host público; a origem aberta é sempre a do teste.
 * O estado vazio é explícito: sem ele o `browser.newContext()` herda o storageState do dono (fixture `storageState`) e o visitante entraria logado. */
async function openAsVisitor(browser: Browser, link: string) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await blockExternalBrowserRequests(page);
  const { pathname, hash } = new URL(link);
  await page.goto(`${webUrl(pathname)}${hash}`);
  return { page, close: () => context.close() };
}

test("the generated link shows the agenda without a session and without any editing control", async ({ page, browser, owner }) => {
  const { title, id } = await createTodayTask(page, "Reunião do link");
  const link = await generateLinkThroughSettings(page, owner.id);
  expect(link).toContain("/compartilhado#");

  // Sanidade: o dono vê os controles de edição que o visitante não pode ter.
  await page.goto(webUrl(`/${owner.id}`));
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  // O status muda pelo gesto da linha: o link carrega os atalhos de teclado dele.
  await expect(page.getByRole("link", { name: title })).toHaveAttribute("aria-keyshortcuts", /Alt\+Shift\+ArrowRight/);
  await expect(page.getByRole("button", { name: "Buscar e criar" })).toBeVisible();
  const ownerGlyph = await agendaRow(page, title).locator("[data-project-mark]").first().getAttribute("data-project-glyph");
  expect(ownerGlyph).toBeTruthy();

  const visitor = await openAsVisitor(browser, link);
  try {
    await expect(visitor.page).toHaveURL(webUrl(`/${owner.id}`));
    await expect(visitor.page.getByRole("complementary", { name: "Visualização por link" })).toContainText("somente leitura");
    await expect(visitor.page.getByRole("link", { name: title })).toBeVisible();
    // A marca do projeto aparece como para o dono: o visitante também lê o catálogo (ADR 0034).
    // A marca e decorativa na linha (o nome do projeto vem ao lado): confere o desenho dela na linha da tarefa.
    const row = agendaRow(visitor.page, title);
    await expect(row).toContainText("diario");
    await expect(row.locator(`[data-project-mark][data-project-glyph="${ownerGlyph}"] svg path`).first()).toBeAttached();

    await expect(visitor.page.getByRole("link", { name: title })).not.toHaveAttribute("aria-keyshortcuts");
    await expect(visitor.page.getByText(/Alt\+Shift\+seta/)).toHaveCount(0);
    await expect(visitor.page.getByRole("button", { name: /Mudar status|Trocar status/ })).toHaveCount(0);
    await expect(visitor.page.getByRole("button", { name: "Buscar e criar" })).toHaveCount(0);

    // O servidor também recusa escrita do visitante, não só a tela.
    const write = await visitor.page.request.post(webUrl("/api/tasks"), {
      data: { name: "Escrita do visitante" },
      headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
    });
    expect(write.status()).toBeGreaterThanOrEqual(400);
    expect(write.status()).toBeLessThan(500);
  } finally {
    await visitor.close();
  }

  // O atalho do dono vale de verdade: Alt+Shift+seta para a direita marca a tarefa como feita, e o status fica gravado.
  await page.getByRole("link", { name: title }).focus();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect.poll(async () => (await readTaskThroughApi(page, id)).status).toBe("done");
});

test("an invalid link shows an error message and none of the owner's data", async ({ page, browser, owner }) => {
  const title = await createTaskForToday(page, "Segredo do link inválido");
  const link = await generateLinkThroughSettings(page, owner.id);
  const goodToken = new URL(link).hash.slice(1);
  const wrongToken = `${goodToken.slice(0, -1)}${goodToken.endsWith("A") ? "B" : "A"}`;

  for (const hash of [`#${wrongToken}`, "#token-que-nunca-existiu", ""]) {
    const visitor = await openAsVisitor(browser, `${webUrl("/compartilhado")}${hash}`);
    try {
      await expect(visitor.page.getByRole("status")).toHaveText(INVALID_LINK_MESSAGE);
      await expect(visitor.page).toHaveURL(webUrl(`/compartilhado${hash}`));
      await expect(visitor.page.getByText(title)).toHaveCount(0);
      expect((await visitor.page.request.get(webUrl("/api/tasks"))).status()).toBe(401);
      await visitor.page.goto(webUrl(`/${owner.id}`));
      await expect(visitor.page.getByText(title)).toHaveCount(0);
    } finally {
      await visitor.close();
    }
  }
});

test("a link revoked through the settings shows an error message and none of the data when opened again", async ({ page, browser, owner }) => {
  const title = await createTaskForToday(page, "Segredo do link revogado");
  const link = await generateLinkThroughSettings(page, owner.id);

  // Antes de revogar o link vale: sem isso, o erro depois nao provaria a revogacao.
  const before = await openAsVisitor(browser, link);
  try {
    await expect(before.page.getByRole("link", { name: title })).toBeVisible();
  } finally {
    await before.close();
  }

  await revokeLinkThroughSettings(page, owner.id);

  const after = await openAsVisitor(browser, link);
  try {
    await expect(after.page.getByRole("status")).toHaveText(INVALID_LINK_MESSAGE);
    await expect(after.page.getByText(title)).toHaveCount(0);
    expect((await after.page.request.get(webUrl("/api/tasks"))).status()).toBe(401);
  } finally {
    await after.close();
  }
});
