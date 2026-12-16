import { expect, type Page } from "@playwright/test";
import { createProjectThroughApi, createTaskThroughApi, editTaskThroughApi, readTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";
import { MOBILE } from "./profiles";

const { test } = signedInTest(__filename);

// 14:00 e 15:30 no fuso da timeline (America/Sao_Paulo, UTC-3), num sabado distante: nunca vira "atrasada".
const STARTS_AT = "2031-03-15T17:00:00Z";
const ENDS_AT = "2031-03-15T18:30:00Z";

const STALE_ON_DETAIL = "Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo.";
const STALE_ON_EDIT = "Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira o que você digitou e salve de novo.";

/** A linha "Início", "Término", "Projeto" ou "Tags" da seção Informações: o valor vem sempre ligado ao rótulo. */
function fact(page: Page, label: string) {
  return page.locator('dl[aria-label="Informações"] > div').filter({ has: page.getByText(label, { exact: true }) });
}

function listRow(page: Page, title: string) {
  return page.getByRole("listitem").filter({ has: page.getByRole("link", { name: title }) });
}

async function pickStartTime(page: Page, hour: string, minute: string) {
  await page.getByRole("button", { name: "Hora de início" }).click();
  await page.getByRole("listbox", { name: "Hora", exact: true }).getByRole("option", { name: hour, exact: true }).click();
  await page.getByRole("listbox", { name: "Minuto", exact: true }).getByRole("option", { name: minute, exact: true }).click();
}

/** A aba de um status na lista de tarefas e o painel dela: o nome traz a contagem ("Feitas, 1"). */
function statusTab(page: Page, name: string) {
  return page.getByRole("tab", { name: new RegExp(`^${name}, \\d+$`) });
}
function statusPanel(page: Page, name: string) {
  return page.getByRole("tabpanel", { name: new RegExp(`^${name}, \\d+$`) });
}

async function openStatusChoice(page: Page, current: string, title: string) {
  await page.getByRole("button", { name: `Status: ${current}. Trocar status de ${title}` }).click();
}

test("the task detail shows what was saved: title, times, tags, project and description", MOBILE, async ({ page, owner }) => {
  const title = `Reformar a cozinha ${Date.now()}`;
  const project = `Casa nova ${Date.now()}`;
  const projectId = await createProjectThroughApi(page, project);
  const taskId = await createTaskThroughApi(page, {
    name: title,
    description: "Escolher o piso antes de chamar o pedreiro.",
    priority: "high",
    status: "todo",
    tags: ["obra", "compras"],
    projectId,
    startedAt: STARTS_AT,
    estimatedFinishAt: ENDS_AT,
  });

  await page.goto(webUrl(`/${owner.id}/tarefas/${taskId}`));

  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(fact(page, "Projeto")).toContainText(project);
  await expect(fact(page, "Início")).toContainText("Sáb, 15 mar · 14:00");
  await expect(fact(page, "Término")).toContainText("Sáb, 15 mar · 15:30");
  await expect(fact(page, "Tags").getByRole("list", { name: "Tags da tarefa" }).getByRole("listitem")).toHaveText(["#compras", "#obra"]);
  await expect(page.getByText("Escolher o piso antes de chamar o pedreiro.")).toBeVisible();
  await expect(page.getByRole("button", { name: `Status: Em aberto. Trocar status de ${title}` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Prioridade: Alta. Trocar prioridade de ${title}` })).toBeVisible();
});

test("an edit shows in the detail and in the list", MOBILE, async ({ page, owner }) => {
  const stamp = Date.now();
  const title = `Revisar o contrato ${stamp}`;
  const newTitle = `Contrato assinado ${stamp}`;
  const taskId = await createTaskThroughApi(page, {
    name: title,
    description: "Versão inicial.",
    status: "todo",
    tags: ["trabalho", "burocracia"],
    startedAt: STARTS_AT,
    estimatedFinishAt: ENDS_AT,
  });

  await page.goto(webUrl(`/${owner.id}/tarefas/${taskId}/editar`));
  await page.getByRole("textbox", { name: "Título" }).fill(newTitle);
  await pickStartTime(page, "13", "15");
  await page.getByRole("button", { name: "Remover tag burocracia" }).click();
  await page.getByRole("textbox", { name: "Nova tag" }).fill("assinado");
  await page.getByRole("textbox", { name: "Nova tag" }).press("Enter");
  await page.getByRole("textbox", { name: "Descrição" }).fill("Assinado e enviado.");
  await page.getByRole("button", { name: "Salvar" }).click();

  await expect(page).toHaveURL(webUrl(`/${owner.id}/tarefas/${taskId}`));
  await expect(page.getByRole("heading", { level: 1, name: newTitle })).toBeVisible();
  await expect(fact(page, "Início")).toContainText("Sáb, 15 mar · 13:15");
  await expect(fact(page, "Término")).toContainText("Sáb, 15 mar · 15:30");
  await expect(fact(page, "Tags").getByRole("list", { name: "Tags da tarefa" }).getByRole("listitem")).toHaveText(["#assinado", "#trabalho"]);
  await expect(page.getByText("Assinado e enviado.")).toBeVisible();
  await expect(page.getByText("Versão inicial.")).toHaveCount(0);

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  const row = listRow(page, newTitle);
  await expect(row).toBeVisible();
  await expect(row).toContainText("#assinado");
  await expect(row).not.toContainText("#burocracia");
  await expect(listRow(page, title)).toHaveCount(0);
});

test("completing a task and undoing it changes its situation in the detail and in the list", async ({ page, owner }) => {
  const title = `Enviar o relatório ${Date.now()}`;
  const taskId = await createTaskThroughApi(page, { name: title, status: "todo", startedAt: STARTS_AT, estimatedFinishAt: ENDS_AT });
  const detail = webUrl(`/${owner.id}/tarefas/${taskId}`);

  await page.goto(detail);
  await openStatusChoice(page, "Em aberto", title);
  await page.getByRole("option", { name: "Feito" }).click();
  await expect(page.getByRole("button", { name: `Status: Feito. Trocar status de ${title}` })).toBeVisible();
  expect((await readTaskThroughApi(page, taskId)).status).toBe("done");

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  // A lista abre em Em aberto: a tarefa concluída não está ali, só na aba Feitas, com o glifo de Feito.
  await expect(statusPanel(page, "Em aberto").getByRole("link", { name: title })).toHaveCount(0);
  await statusTab(page, "Feitas").click();
  await expect(statusPanel(page, "Feitas").getByRole("link", { name: title }).getByRole("img", { name: "Feito" })).toBeVisible();

  await page.goto(detail);
  await openStatusChoice(page, "Feito", title);
  await page.getByRole("option", { name: "Em aberto" }).click();
  await expect(page.getByRole("button", { name: `Status: Em aberto. Trocar status de ${title}` })).toBeVisible();
  expect((await readTaskThroughApi(page, taskId)).status).toBe("todo");

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(statusPanel(page, "Em aberto").getByRole("link", { name: title }).getByRole("img", { name: "Em aberto" })).toBeVisible();
});

test("saving an edit of a task that changed meanwhile shows the conflict message and does not overwrite", async ({ page, owner }) => {
  const title = `Planejar a viagem ${Date.now()}`;
  const concurrentTitle = `${title} (outra aba)`;
  const taskId = await createTaskThroughApi(page, {
    name: title,
    description: "Descrição original.",
    status: "todo",
    startedAt: STARTS_AT,
    estimatedFinishAt: ENDS_AT,
  });

  await page.goto(webUrl(`/${owner.id}/tarefas/${taskId}/editar`));
  await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue(title);
  await page.getByRole("textbox", { name: "Descrição" }).fill("Descrição digitada nesta tela.");

  // Outra aba muda o título depois que esta tela abriu: a revisão que a tela leu ficou velha.
  await editTaskThroughApi(page, taskId, { name: concurrentTitle });

  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: STALE_ON_EDIT })).toBeVisible();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/tarefas/${taskId}/editar`));
  // Nada foi gravado pela tela velha, e a versão nova do título entrou no formulário sem apagar o que foi digitado.
  const saved = await readTaskThroughApi(page, taskId);
  expect(saved.name).toBe(concurrentTitle);
  expect(saved.description).toBe("Descrição original.");
  await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue(concurrentTitle);
  await expect(page.getByRole("textbox", { name: "Descrição" })).toHaveValue("Descrição digitada nesta tela.");

  // Conferido, salvar de novo vale: a edição de outra aba continua, e a descrição digitada entra.
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/tarefas/${taskId}`));
  await expect(page.getByRole("heading", { level: 1, name: concurrentTitle })).toBeVisible();
  await expect(page.getByText("Descrição digitada nesta tela.")).toBeVisible();
});

test("changing the status on a detail that went stale shows the conflict message and does not overwrite", async ({ page, owner }) => {
  const title = `Marcar o dentista ${Date.now()}`;
  const concurrentTitle = `${title} (outra aba)`;
  const taskId = await createTaskThroughApi(page, { name: title, status: "todo", startedAt: STARTS_AT, estimatedFinishAt: ENDS_AT });

  await page.goto(webUrl(`/${owner.id}/tarefas/${taskId}`));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

  await editTaskThroughApi(page, taskId, { name: concurrentTitle });

  await openStatusChoice(page, "Em aberto", title);
  await page.getByRole("option", { name: "Feito" }).click();

  await expect(page.getByRole("alert").filter({ hasText: STALE_ON_DETAIL })).toBeVisible();
  // A tela relê a versão atual e o status não foi trocado.
  await expect(page.getByRole("heading", { level: 1, name: concurrentTitle })).toBeVisible();
  await expect(page.getByRole("button", { name: `Status: Em aberto. Trocar status de ${concurrentTitle}` })).toBeVisible();
  const saved = await readTaskThroughApi(page, taskId);
  expect(saved.status).toBe("todo");
  expect(saved.name).toBe(concurrentTitle);
});
