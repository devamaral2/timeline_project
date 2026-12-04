import { expect, type Page } from "@playwright/test";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

// Roda tambem no perfil de celular (`mobile` em playwright.config.ts).
const MOBILE = { tag: "@mobile" };

/** Cria pela tela de nova tarefa, com status "A fazer" para a tarefa cair na lista. */
async function createTaskThroughForm(page: Page, userId: string, title: string) {
  await page.goto(`${process.env.E2E_WEB_URL}/${userId}/tarefas/nova`);
  await page.getByRole("textbox", { name: "Título" }).fill(title);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "A fazer" }).click();
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeHidden();
}

function taskLink(page: Page, title: string) {
  return page.getByRole("link", { name: title });
}

test("a task created on the new task screen is listed and survives a reload", MOBILE, async ({ page, owner }) => {
  const title = `Pagar a luz ${Date.now()}`;
  await createTaskThroughForm(page, owner.id, title);

  await page.goto(`${process.env.E2E_WEB_URL}/${owner.id}/tarefas`);
  await expect(taskLink(page, title)).toBeVisible();
  await page.reload();
  await expect(taskLink(page, title)).toBeVisible();
});

test("a task without a title is refused with a visible error and nothing is saved", async ({ page, owner }) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/tasks") writes.push(request.url());
  });
  await page.goto(`${process.env.E2E_WEB_URL}/${owner.id}/tarefas/nova`);
  await page.getByRole("textbox", { name: "Título" }).fill("   ");
  await page.getByRole("button", { name: "Salvar" }).click();

  await expect(page.getByText("Dê um título à tarefa.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/tarefas\/nova$/);
  expect(writes).toEqual([]);
});

test("a task of one user is not listed for another user", async ({ page, otherPage, owner, other }) => {
  const title = `Segredo do dono ${Date.now()}`;
  await createTaskThroughForm(page, owner.id, title);
  await page.goto(`${process.env.E2E_WEB_URL}/${owner.id}/tarefas`);
  await expect(taskLink(page, title)).toBeVisible();

  // A lista do outro usuario ja carregou quando a tarefa dele aparece: so entao a ausencia da do dono vale.
  const ownTitle = `Tarefa do outro ${Date.now()}`;
  await createTaskThroughForm(otherPage, other.id, ownTitle);
  await otherPage.goto(`${process.env.E2E_WEB_URL}/${other.id}/tarefas`);
  await expect(taskLink(otherPage, ownTitle)).toBeVisible();
  await expect(taskLink(otherPage, title)).toHaveCount(0);
});
