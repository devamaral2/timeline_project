import type { Page } from "@playwright/test";
import type { E2eUser } from "./create-file-user";
import { webUrl } from "./web-url";

/** Preenche e envia a tela de login (já aberta). */
export async function fillLoginForm(page: Page, credentials: { email: string; password: string }) {
  await page.getByLabel("E-mail").fill(credentials.email);
  await page.getByLabel("Senha").fill(credentials.password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

/** Abre o login do web, entra pela tela e espera a agenda do usuário. */
export async function signInThroughScreen(page: Page, user: E2eUser) {
  await page.goto(webUrl());
  await fillLoginForm(page, user);
  await page.waitForURL(new RegExp(`/${user.id}$`));
}
