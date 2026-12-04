import { expect, type Page } from "@playwright/test";
import { createTaskThroughApi, readTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

function webUrl(path: string): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}

/** O cabeçalho da gaveta da principal: o rótulo carrega o nome da principal e "N de M feitas". */
function drawerToggle(page: Page, parent: string, progress: string) {
  return page.getByRole("button", { name: `Subtarefas de “${parent}”: ${progress}`, exact: true });
}

function drawerItems(page: Page, parent: string) {
  return page.getByRole("list", { name: `Subtarefas de “${parent}”`, exact: true });
}

/** Cria a subtarefa no modal "Subtarefas" da edição da principal, com o texto da busca, e salva a edição. */
async function addSubtaskThroughForm(page: Page, userId: string, parentId: string, subtaskTitle: string) {
  await page.goto(webUrl(`/${userId}/tarefas/${parentId}/editar`));
  await page.getByRole("button", { name: "Adicionar subtarefa" }).click();
  const picker = page.getByRole("dialog", { name: "Subtarefas", exact: true });
  await picker.getByRole("searchbox", { name: "Buscar subtarefa" }).fill(subtaskTitle);
  await picker.getByRole("button", { name: `Criar “${subtaskTitle}”`, exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(page.getByRole("button", { name: `Remover a subtarefa “${subtaskTitle}”` })).toBeVisible();
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeHidden();
}

test("a subtask created from its parent is listed in the parent's drawer and counted", async ({ page, owner }) => {
  const stamp = Date.now();
  const parent = `Organizar a mudança ${stamp}`;
  const subtask = `Contratar o caminhão ${stamp}`;
  const parentId = await createTaskThroughApi(page, { name: parent, status: "todo" });

  await addSubtaskThroughForm(page, owner.id, parentId, subtask);

  const saved = await readTaskThroughApi(page, parentId);
  expect(saved.subtaskIds).toHaveLength(1);

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(drawerToggle(page, parent, "0 de 1 feita")).toBeVisible();
  // A subtarefa mora na gaveta da principal e não é uma linha solta da lista.
  await expect(drawerItems(page, parent).getByRole("link", { name: subtask })).toBeVisible();
  await expect(page.getByRole("link", { name: subtask })).toHaveCount(1);
  await expect(page.getByRole("link", { name: parent })).toHaveCount(1);
});

test("the subtask count follows subtasks being added, completed and reopened", async ({ page, owner }) => {
  const stamp = Date.now();
  const parent = `Preparar a viagem ${stamp}`;
  const first = `Comprar as passagens ${stamp}`;
  const second = `Reservar o hotel ${stamp}`;
  const parentId = await createTaskThroughApi(page, { name: parent, status: "todo" });
  await createTaskThroughApi(page, { name: first, status: "todo", parentTaskId: parentId });

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(drawerToggle(page, parent, "0 de 1 feita")).toBeVisible();

  // Criar: a segunda subtarefa vem pela tela de edição e o número sobe sem recarregar a lista velha.
  await addSubtaskThroughForm(page, owner.id, parentId, second);
  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(drawerToggle(page, parent, "0 de 2 feitas")).toBeVisible();
  await expect(drawerItems(page, parent).getByRole("link")).toHaveText([first, second]);

  // Concluir: marcar a primeira como feita muda a fração na mesma tela e depois de recarregar.
  await page.getByRole("button", { name: `A fazer. Mudar status de “${first}”`, exact: true }).click();
  await page.getByRole("option", { name: "Feito", exact: true }).click();
  await expect(drawerToggle(page, parent, "1 de 2 feitas")).toBeVisible();
  await page.reload();
  await expect(drawerToggle(page, parent, "1 de 2 feitas")).toBeVisible();

  // Concluir a outra fecha a conta; reabrir uma devolve o número.
  await page.getByRole("button", { name: `A fazer. Mudar status de “${second}”`, exact: true }).click();
  await page.getByRole("option", { name: "Feito", exact: true }).click();
  await expect(drawerToggle(page, parent, "2 de 2 feitas")).toBeVisible();

  await page.getByRole("button", { name: `Feito. Mudar status de “${first}”`, exact: true }).click();
  await page.getByRole("option", { name: "A fazer", exact: true }).click();
  await expect(drawerToggle(page, parent, "1 de 2 feitas")).toBeVisible();
  await page.reload();
  await expect(drawerToggle(page, parent, "1 de 2 feitas")).toBeVisible();
});
