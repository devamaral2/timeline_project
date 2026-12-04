import { expect, test, type Page } from "@playwright/test";
import { blockExternalBrowserRequests } from "./browser-network";
import { createE2eInviteForFile } from "./create-invite";

// Senha de teste que cumpre todos os requisitos (tamanho, maiuscula, numero, especial); nada de senha real.
const NEW_PASSWORD = "Convite-e2e-Senha-42!";

async function openInvite(page: Page, link: string) {
  await blockExternalBrowserRequests(page);
  await page.goto(link);
}

async function fillPasswords(page: Page, password: string) {
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByLabel("Confirmar senha").fill(password);
}

const INVALID_TITLE = "Este convite não é válido";

test("aceitar um convite valido cria a conta e deixa entrar no produto", async ({ page }) => {
  const invite = await createE2eInviteForFile(__filename);
  await openInvite(page, invite.link);
  await expect(page.getByRole("heading", { name: `Olá, ${invite.name}` })).toBeVisible();
  await expect(page.getByText("Crie sua senha para aceitar o convite enviado para")).toBeVisible();

  // Senha fraca: o botao so habilita quando os requisitos e a confirmacao batem.
  await fillPasswords(page, "fraca");
  await expect(page.getByRole("button", { name: "Aceitar convite" })).toBeDisabled();
  await fillPasswords(page, NEW_PASSWORD);
  await page.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(page.getByRole("heading", { name: "Convite aceito" })).toBeVisible();
  await expect(page.getByText("Sua conta foi ativada com sucesso.")).toBeVisible();

  // A conta criada entra pelo login e chega ao produto.
  await page.getByRole("link", { name: "Continuar" }).click();
  await page.getByLabel("E-mail").fill(invite.email);
  await page.getByLabel("Senha").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(new RegExp(`/${invite.id}$`));
  const status = await page.evaluate(async () => (await fetch("/api/tasks", { credentials: "same-origin" })).status);
  expect(status).toBe(200);
});

test("convite ja usado e recusado com mensagem clara", async ({ page, browser }) => {
  const invite = await createE2eInviteForFile(__filename);
  await openInvite(page, invite.link);
  await page.getByRole("button", { name: "Aceitar convite" }).waitFor();
  await fillPasswords(page, NEW_PASSWORD);

  // Outra pessoa aceita o mesmo link enquanto este formulario segue aberto.
  const context = await browser.newContext();
  try {
    const first = await context.newPage();
    await openInvite(first, invite.link);
    await fillPasswords(first, NEW_PASSWORD);
    await first.getByRole("button", { name: "Aceitar convite" }).click();
    await expect(first.getByRole("heading", { name: "Convite aceito" })).toBeVisible();

    // O formulario aberto antes recebe a recusa ao enviar...
    await page.getByRole("button", { name: "Aceitar convite" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Convite" })).toHaveText("Convite inválido, já utilizado ou expirado.");
    await expect(page.getByRole("heading", { name: "Convite aceito" })).toHaveCount(0);

    // ...e quem abre o link de novo ve que ele nao vale mais.
    const again = await context.newPage();
    await openInvite(again, invite.link);
    await expect(again.getByRole("heading", { name: INVALID_TITLE })).toBeVisible();
    await expect(again.getByText("Ele pode ter expirado ou já ter sido usado.")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("convite expirado e recusado com mensagem clara", async ({ page }) => {
  const invite = await createE2eInviteForFile(__filename, { expired: true });
  await openInvite(page, invite.link);
  await expect(page.getByRole("heading", { name: INVALID_TITLE })).toBeVisible();
  await expect(page.getByText("Peça um novo convite ao administrador.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aceitar convite" })).toHaveCount(0);

  // A conta nao foi ativada: o login com qualquer senha continua recusado.
  await page.goto(process.env.E2E_WEB_URL!);
  await page.getByLabel("E-mail").fill(invite.email);
  await page.getByLabel("Senha").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByText("E-mail ou senha incorretos.", { exact: true })).toBeVisible();
});

test("codigo invalido ou ausente e recusado com mensagem clara", async ({ page }) => {
  const invite = await createE2eInviteForFile(__filename);
  const base = new URL(invite.link);

  await openInvite(page, `${base.origin}${base.pathname}#token=codigo-que-nao-existe`);
  await expect(page.getByRole("heading", { name: INVALID_TITLE })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aceitar convite" })).toHaveCount(0);

  await page.goto(`${base.origin}${base.pathname}`);
  await page.reload();
  await expect(page.getByRole("heading", { name: INVALID_TITLE })).toBeVisible();
});
