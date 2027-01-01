import { expect, test, type Page } from "@playwright/test";
import { blockExternalBrowserRequests } from "./browser-network";
import { createE2eUserForFile, type E2eUser } from "./create-file-user";
import { fillLoginForm, signInThroughScreen } from "./login-screen";
import { browserGetStatus } from "./session-status";
import { sessionChange, webUrl } from "./web-url";
import { createTaskThroughApi } from "./task-api";

// Um usuario so, mas cada cenario entra pela tela no proprio contexto: cada login e uma sessao propria no Auth,
// entao sair ou revogar num cenario nao derruba os outros.
let user: E2eUser;
test.beforeAll(async () => { user = await createE2eUserForFile(__filename); });

const loginForm = (page: Page) => page.getByRole("region", { name: "Entrar na conta" });

async function signInThroughLogin(page: Page) {
  await blockExternalBrowserRequests(page);
  await signInThroughScreen(page, user);
}

test("a protected page opened without a session leads to the login and returns to it after signing in", async ({ page }) => {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl(`/${user.id}/tarefas`));

  await expect(loginForm(page)).toBeVisible();
  await expect(page).not.toHaveURL(/\/tarefas/);
  await fillLoginForm(page, user);

  await expect(page).toHaveURL(webUrl(`/${user.id}/tarefas`));
  await expect(page.getByRole("navigation", { name: "Navegação inferior" })).toBeVisible();
});

test("a login destination that points to another site is ignored", async ({ page }) => {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl("/?next=//example.com/roubo"));
  await expect(loginForm(page)).toBeVisible();
  await fillLoginForm(page, user);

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
  expect(await browserGetStatus(page, "/api/tasks")).toBe(401);
  expect(await browserGetStatus(page, "/api/session")).toBe(401);
});

test("a session that expires in the middle of use leads to the login with a message", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signInThroughLogin(page);
  await createTaskThroughApi(page, { name: `Tarefa da sessao ${Date.now()}`, status: "todo" });
  // Com a agenda ainda carregando, um pedido dela leva o 401 logo depois da saida e a pagina apaga os cookies antes do teste.
  // O `reload` e porque a espera so recomeca num documento novo, e o login troca de tela no mesmo.
  await page.reload({ waitUntil: "networkidle" });

  // A sessao acaba como acaba para quem a usa: o acesso (15 minutos) vence e o refresh ja foi revogado, aqui por
  // uma saida da conta em outro navegador que tinha a mesma sessao.
  const elsewhere = await browser.newContext({ storageState: await page.context().storageState() });
  try {
    const logout = await elsewhere.request.post(webUrl("/api/session/logout"), sessionChange());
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
