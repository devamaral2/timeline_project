import { expect, type Page } from "@playwright/test";
import { createTaskThroughApi, readTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

const NOT_FOUND = "Tarefa não encontrada.";

function webUrl(path: string): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}

/** Cria a tarefa do dono pela API, com texto que nunca deve aparecer para o outro usuário. */
async function createSecretTask(page: Page) {
  const stamp = Date.now();
  const title = `Plano secreto do dono ${stamp}`;
  const description = `Nota reservada ${stamp}: cofre na sala.`;
  const taskId = await createTaskThroughApi(page, { name: title, description, status: "todo", tags: ["reservada"] });
  return { taskId, title, description };
}

async function expectNothingOfTheOwner(page: Page, secret: { title: string; description: string }) {
  await expect(page.getByRole("alert").filter({ hasText: NOT_FOUND })).toBeVisible();
  await expect(page.getByText(secret.title)).toHaveCount(0);
  await expect(page.getByText(secret.description)).toHaveCount(0);
  await expect(page.getByText("#reservada")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Título" })).toHaveCount(0);
}

test("another user opening the task detail by its direct URL sees no data and a clear not-found message", async ({ page, otherPage, owner, other }) => {
  const secret = await createSecretTask(page);

  // Sanidade: o dono abre a mesma URL e vê a tarefa; sem isso a ausencia do outro lado nao prova nada.
  await page.goto(webUrl(`/${owner.id}/tarefas/${secret.taskId}`));
  await expect(page.getByRole("heading", { level: 1, name: secret.title })).toBeVisible();

  await otherPage.goto(webUrl(`/${other.id}/tarefas/${secret.taskId}`));
  await expectNothingOfTheOwner(otherPage, secret);
  await expect(otherPage.getByRole("heading", { level: 1 })).toHaveCount(0);
});

test("another user opening the task edit by its direct URL gets the same not-found, with no form of the owner's data", async ({ page, otherPage, other }) => {
  const secret = await createSecretTask(page);

  await otherPage.goto(webUrl(`/${other.id}/tarefas/${secret.taskId}/editar`));
  await expectNothingOfTheOwner(otherPage, secret);
  await expect(otherPage.getByRole("button", { name: "Salvar" })).toHaveCount(0);
});

test("another user typing the owner's own URL (owner id in the path) still sees nothing of the task", async ({ page, otherPage, owner }) => {
  const secret = await createSecretTask(page);

  await otherPage.goto(webUrl(`/${owner.id}/tarefas/${secret.taskId}`));
  await expectNothingOfTheOwner(otherPage, secret);
});

test("the API as another user neither reads nor changes nor deletes the owner's task", async ({ page, otherPage }) => {
  const secret = await createSecretTask(page);
  const taskUrl = webUrl(`/api/tasks/${secret.taskId}`);
  const before = await readTaskThroughApi(page, secret.taskId);

  const read = await otherPage.request.get(taskUrl);
  expect(read.status()).toBe(403);
  expect(await read.text()).not.toContain(secret.title);
  expect(await read.text()).not.toContain(secret.description);

  const change = await otherPage.request.patch(taskUrl, { data: { name: "Invadida", expectedRevision: before.revision } });
  expect(change.status()).toBe(403);

  const removal = await otherPage.request.delete(taskUrl);
  expect(removal.status()).toBe(403);

  // Nada mudou para o dono: a tarefa segue la, intacta e na mesma revisao.
  const after = await readTaskThroughApi(page, secret.taskId);
  expect(after.name).toBe(secret.title);
  expect(after.description).toBe(secret.description);
  expect(after.revision).toBe(before.revision);
});
