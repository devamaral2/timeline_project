import { expect, type Page } from "@playwright/test";
import { createProjectThroughApi, createTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

// O projeto padrao de cada usuario (ADR 0022): o nome e sempre `diario`.
const DEFAULT_PROJECT = "diario";

function webUrl(path: string): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}

/** A linha "Projeto" da seção Informações dos detalhes da tarefa. */
function projectFact(page: Page) {
  return page.locator('dl[aria-label="Informações"] > div').filter({ has: page.getByText("Projeto", { exact: true }) });
}

/** A seção "Tarefas" da página do projeto. */
function projectTasks(page: Page) {
  return page.getByRole("region", { name: "Tarefas" });
}

/** Preenche o título, deixa o status em "A fazer" (para cair na lista) e salva; `project` abre a escolha e cria o projeto pelo modal. */
async function createTaskThroughForm(page: Page, userId: string, title: string, newProject?: string) {
  await page.goto(webUrl(`/${userId}/tarefas/nova`));
  await page.getByRole("textbox", { name: "Título" }).fill(title);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "A fazer" }).click();
  if (newProject) {
    await page.getByRole("button", { name: `Projeto: ${DEFAULT_PROJECT}. Trocar` }).click();
    const picker = page.getByRole("dialog", { name: "Projeto" });
    await picker.getByRole("searchbox", { name: "Buscar projeto" }).fill(newProject);
    await picker.getByRole("button", { name: `Criar “${newProject}”` }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByRole("button", { name: `Projeto: ${newProject}. Trocar` })).toBeVisible();
  }
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeHidden();
}

/** Abre o detalhe da tarefa pela lista e segue o link do projeto até a página dele. */
async function openProjectFromTask(page: Page, userId: string, title: string, projectName: string) {
  await page.goto(webUrl(`/${userId}/tarefas`));
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(projectFact(page)).toContainText(projectName);
  await page.getByRole("link", { name: `Abrir o projeto ${projectName}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: projectName })).toBeVisible();
}

test("a project created on the task form holds the task and lists it on the project page", async ({ page, owner }) => {
  const stamp = Date.now();
  const title = `Planejar a viagem ${stamp}`;
  const project = `Viagem ao sul ${stamp}`;

  await createTaskThroughForm(page, owner.id, title, project);
  await openProjectFromTask(page, owner.id, title, project);

  await expect(projectTasks(page).getByRole("link", { name: title })).toBeVisible();
  // O vínculo vem do servidor, não do estado da tela: recarregar mostra o mesmo.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: project })).toBeVisible();
  await expect(projectTasks(page).getByRole("link", { name: title })).toBeVisible();
});

test("a task assigned to an existing project shows on that project page", async ({ page, owner }) => {
  const stamp = Date.now();
  const title = `Escolher o hotel ${stamp}`;
  const project = `Hospedagem ${stamp}`;
  await createProjectThroughApi(page, project);

  await page.goto(webUrl(`/${owner.id}/tarefas/nova`));
  await page.getByRole("textbox", { name: "Título" }).fill(title);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "A fazer" }).click();
  await page.getByRole("button", { name: `Projeto: ${DEFAULT_PROJECT}. Trocar` }).click();
  await page.getByRole("dialog", { name: "Projeto" }).getByRole("button", { name: `Escolher “${project}”` }).click();
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeHidden();

  await openProjectFromTask(page, owner.id, title, project);
  await expect(projectTasks(page).getByRole("link", { name: title })).toBeVisible();
});

test("a task created without choosing a project lands in the default project", async ({ page, owner }) => {
  const title = `Pagar o condomínio ${Date.now()}`;

  await createTaskThroughForm(page, owner.id, title);
  await openProjectFromTask(page, owner.id, title, DEFAULT_PROJECT);

  await expect(projectTasks(page).getByRole("link", { name: title })).toBeVisible();
});

test("another user can neither read, edit nor delete a project of the owner, and nothing changes", async ({ page, otherPage, owner, other }) => {
  const stamp = Date.now();
  const project = `Reforma do sítio ${stamp}`;
  const title = `Comprar tinta ${stamp}`;
  const description = "Pintar a casa e trocar o telhado.";
  const projectId = await createProjectThroughApi(page, project);
  await createTaskThroughApi(page, { name: title, status: "todo", projectId });
  const saved = await page.request.patch(webUrl(`/api/projects/${projectId}`), { data: { description } });
  expect(saved.status()).toBe(200);

  // Pela API, com a sessão do outro usuário: o projeto do dono responde como se não existisse.
  const read = await otherPage.request.get(webUrl(`/api/projects/${projectId}`));
  expect(read.status()).toBe(404);
  const edit = await otherPage.request.patch(webUrl(`/api/projects/${projectId}`), { data: { description: "Invadido pelo outro usuário." } });
  expect(edit.status()).toBe(404);
  const remove = await otherPage.request.delete(webUrl(`/api/projects/${projectId}`));
  expect(remove.status()).toBeGreaterThanOrEqual(400);

  // Pela interface: a página do projeto do dono, aberta pelo outro usuário, não mostra nada dele nem oferece edição.
  await otherPage.goto(webUrl(`/${other.id}/projetos/${projectId}`));
  await expect(otherPage.getByText("Projeto não encontrado.")).toBeVisible();
  await expect(otherPage.getByRole("heading", { level: 1, name: project })).toHaveCount(0);
  await expect(otherPage.getByRole("button", { name: "Mais ações" })).toHaveCount(0);
  await expect(otherPage.getByText(description)).toHaveCount(0);

  // Do lado do dono nada mudou: nome, descrição e tarefa.
  const mine = await page.request.get(webUrl(`/api/projects/${projectId}`));
  expect(mine.status()).toBe(200);
  const detail = (await mine.json()) as { name: string; description: string; tasks: { total: number } };
  expect(detail).toMatchObject({ name: project, description, tasks: { total: 1 } });

  await page.goto(webUrl(`/${owner.id}/projetos/${projectId}`));
  await expect(page.getByRole("heading", { level: 1, name: project })).toBeVisible();
  await expect(page.getByText(description)).toBeVisible();
  await expect(projectTasks(page).getByRole("link", { name: title })).toBeVisible();
});
