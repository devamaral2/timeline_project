import { expect, test, type Page } from "@playwright/test";
import { blockExternalBrowserRequests } from "./browser-network";
import { createE2eUserForFile } from "./create-file-user";
import { createTaskThroughApi } from "./task-api";

// Um usuario so, mas cada cenario entra pela tela no proprio contexto: cada login e uma sessao propria no Auth,
// entao sair ou revogar num cenario nao derruba os outros.
let user: Awaited<ReturnType<typeof createE2eUserForFile>>;
test.beforeAll(async () => { user = await createE2eUserForFile(__filename); });

const webUrl = (path = "") => `${process.env.E2E_WEB_URL}${path}`;
const loginForm = (page: Page) => page.getByRole("region", { name: "Entrar na conta" });

async function fillLogin(page: Page) {
  await page.getByLabel("E-mail").fill(user.email);
  await page.getByLabel("Senha").fill(user.password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

async function signInThroughLogin(page: Page) {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl());
  await fillLogin(page);
  await expect(page).toHaveURL(webUrl(`/${user.id}`));
}

test("a protected page opened without a session leads to the login and returns to it after signing in", async ({ page }) => {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl(`/${user.id}/tarefas`));

  await expect(loginForm(page)).toBeVisible();
  await expect(page).not.toHaveURL(/\/tarefas/);
  await fillLogin(page);

  await expect(page).toHaveURL(webUrl(`/${user.id}/tarefas`));
  await expect(page.getByRole("navigation", { name: "Navegação inferior" })).toBeVisible();
});

test("a login destination that points to another site is ignored", async ({ page }) => {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl("/?next=//example.com/roubo"));
  await expect(loginForm(page)).toBeVisible();
  await fillLogin(page);

  await expect(page).toHaveURL(webUrl(`/${user.id}`));
});

test("signing out ends the session and going back in the browser shows none of the data", async ({ page }) => {
  const title = `Dado sigiloso ${Date.now()}`;
  await signInThroughLogin(page);
  await createTaskThroughApi(page, { name: title, status: "todo" });

  await page.getByRole("link", { name: "Tarefas" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("button", { name: "Sair da conta" }).click();
  await expect(loginForm(page)).toBeVisible();
  await expect(page).toHaveURL(webUrl("/"));

  // O navegador volta para a lista; sem sessao ela nao pode mostrar a tarefa nem deixar a API responder.
  await page.goBack();
  await expect(page.getByText(title)).toHaveCount(0);
  await expect(loginForm(page)).toBeVisible();
  const status = await page.evaluate(async () => (await fetch("/api/tasks", { credentials: "same-origin" })).status);
  expect(status).toBe(401);
  const session = await page.evaluate(async () => (await fetch("/api/session", { credentials: "same-origin" })).status);
  expect(session).toBe(401);
});

test("a session that expires in the middle of use leads to the login with a message", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signInThroughLogin(page);
  await createTaskThroughApi(page, { name: `Tarefa da sessao ${Date.now()}`, status: "todo" });

  // A sessao acaba como acaba para quem a usa: o acesso (15 minutos) vence e o refresh ja foi revogado, aqui por
  // uma saida da conta em outro navegador que tinha a mesma sessao.
  const elsewhere = await browser.newContext({ storageState: await page.context().storageState() });
  try {
    const logout = await elsewhere.request.post(webUrl("/api/session/logout"));
    expect(logout.status()).toBe(204);
  } finally {
    await elsewhere.close();
  }
  const access = (await page.context().cookies()).filter((cookie) => cookie.name.startsWith("braid_access"));
  expect(access).not.toHaveLength(0);
  for (const cookie of access) await page.context().clearCookies({ name: cookie.name });

  await page.getByRole("link", { name: "Tarefas" }).click();

  await expect(loginForm(page)).toBeVisible();
  await expect(loginForm(page).getByRole("status")).toHaveText("Sua sessão acabou. Entre de novo para continuar.");
  expect(errors).toEqual([]);
});
