import { expect, type Page } from "@playwright/test";
import { createTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename, { model: true });

// So o perfil de celular roda este arquivo (`@mobile-only`): a barra inferior e a forma de navegar no celular.
const MOBILE_ONLY = { tag: "@mobile-only" };

const bar = (page: Page) => page.getByRole("navigation", { name: "Navegação inferior" });
const tab = (page: Page, name: string) => bar(page).getByRole("link", { name });

test("the bottom bar takes the person between the task list, the agenda and the artifacts, marking the current screen, and has no Execuções tab", MOBILE_ONLY, async ({ page, owner }) => {
  const title = `Marcar o dentista ${Date.now()}`;
  await createTaskThroughApi(page, { name: title, status: "todo", startedAt: "2031-03-15T17:00:00Z", estimatedFinishAt: "2031-03-15T18:00:00Z" });

  // A janela e a de um celular: a barra inferior cabe inteira na largura.
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await page.goto(webUrl(`/${owner.id}`));
  await expect(bar(page)).toBeVisible();
  const box = await bar(page).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await expect(tab(page, "Agenda")).toHaveAttribute("aria-current", "page");

  await tab(page, "Tarefas").tap();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/tarefas`));
  await expect(tab(page, "Tarefas")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "Agenda")).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await tab(page, "Artefatos").tap();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/notas`));
  await expect(tab(page, "Artefatos")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "Tarefas")).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: title })).toHaveCount(0);

  // As Execuções saíram da barra: ela volta às três abas e o chat leva às threads (ADR 0045).
  await expect(bar(page).getByRole("link", { name: "Execuções" })).toHaveCount(0);
  await expect(bar(page).getByRole("link")).toHaveCount(3);

  await tab(page, "Agenda").tap();
  await expect(page).toHaveURL(webUrl(`/${owner.id}`));
  await expect(tab(page, "Agenda")).toHaveAttribute("aria-current", "page");
});

test("the chat button on the bottom bar opens the chat over the screen and closes it back to the same screen", MOBILE_ONLY, async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}/tarefas`));

  await bar(page).getByRole("button", { name: "Buscar e criar" }).tap();
  const chat = page.getByRole("dialog", { name: "Buscar e criar" });
  await expect(chat).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Mensagem para a IA" })).toBeVisible();

  await bar(page).getByRole("button", { name: "Fechar chat com IA" }).tap();
  await expect(chat).toBeHidden();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/tarefas`));
  await expect(tab(page, "Tarefas")).toHaveAttribute("aria-current", "page");
});
