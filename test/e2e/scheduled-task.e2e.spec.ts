import { expect } from "@playwright/test";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

const { test } = signedInTest(__filename, { model: true });

test("the example text of the name fits a 375px screen", { tag: "@mobile-only" }, async ({ page, owner }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(webUrl(`/${owner.id}/tarefas/nova`));
  await page.getByRole("combobox", { name: "Tipo" }).click();
  await page.getByRole("option", { name: "Agendada" }).click();
  await expect(page.getByRole("textbox", { name: "Instrução" })).toBeVisible();

  // Quanto o texto passa do espaço do campo: o campo corta o que sobra sem mudar de tamanho.
  const overflow = await page.getByRole("textbox", { name: "Título" }).evaluate(async (input: HTMLInputElement) => {
    await document.fonts.ready;
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.letterSpacing = style.letterSpacing;
    const room = input.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    return context.measureText(input.placeholder).width - room;
  });
  expect(overflow).toBeLessThanOrEqual(0);
});

/**
 * S29b: a tarefa agendada mora no `agents.db` (S26) e a tela dela fica na area das execucoes (a thread dela, com o mesmo id): o
 * formulario de nova tarefa cria e abre a thread, a lista de execucoes a mostra, "Executar agora" abre uma execucao de
 * agente (que o worker de verdade conclui) e o detalhe dela e o da execucao (`/execucoes/<id>`). Nada disso passa pela lista
 * de tarefas.
 */
test("a scheduled task is created on the form, listed as a thread, run now, edited and deleted (its thread and run stay), inside the runs area", async ({ page, owner }) => {
  // Cinco telas diferentes do `next dev` e uma execucao ate o fim.
  test.slow();
  const name = `Resumo da manhã ${Date.now()}`;
  const renamed = `${name} editado`;
  // A lista das agendadas saiu: a tarefa e uma thread, e o que ela deixa ao ser excluida volta para a lista de execucoes.
  const listUrl = webUrl(`/${owner.id}/execucoes`);
  const status = (text: string) => page.getByRole("status").filter({ hasText: text });

  await page.goto(webUrl(`/${owner.id}/tarefas/nova`));
  await page.getByRole("combobox", { name: "Tipo" }).click();
  await page.getByRole("option", { name: "Agendada" }).click();
  await page.getByRole("textbox", { name: "Título" }).fill(name);
  await page.getByRole("textbox", { name: "Instrução" }).fill("Diga uma frase curta para começar o dia.");
  await page.getByRole("button", { name: "Salvar" }).click();

  // Criar abre a thread da agendada (o id da thread e o da tarefa), na area das execucoes.
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const threadUrl = page.url();
  // O detalhe antigo da tarefa agendada (Executar agora, Editar, Excluir) segue em /execucoes/agendadas/<id>.
  const taskUrl = threadUrl.replace("/execucoes/threads/", "/execucoes/agendadas/");

  // A thread esta na lista de execucoes, na aba Rotinas (a que repete) ou Reservadas (a de uma vez); a lista de tarefas nao a traz.
  await page.goto(listUrl);
  await page.getByRole("tab", { name: /^Rotinas,/ }).click();
  if ((await page.getByRole("link", { name }).count()) === 0) await page.getByRole("tab", { name: /^Reservadas,/ }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(page.getByRole("link", { name })).toHaveCount(0);
  // A lista de tarefas nao leva as agendadas: criar uma tarefa agendada esta no cabecalho de Execucoes.
  await expect(page.getByRole("link", { name: "Nova tarefa agendada" })).toHaveCount(0);

  await page.goto(taskUrl);
  await page.getByRole("button", { name: "Executar agora" }).click();
  await expect(status("Aguardando próxima execução")).toBeVisible({ timeout: 30_000 });
  const runLink = page.getByRole("list", { name: /^Execuções/ }).getByRole("link");
  await expect(runLink).toHaveCount(1);
  await expect(runLink).toContainText("Concluída");

  // A execucao e uma execucao de agente: o detalhe dela mostra a resposta, a tentativa e o caminho de volta a agendada.
  await runLink.click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/(?!agendadas)[^/]+$`));
  await expect(page.getByRole("list", { name: "Conversa da execução" })).toContainText("Resposta simulada do agente.");
  await expect(page.getByText("Tentativa")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver a tarefa agendada" })).toHaveAttribute("href", new URL(threadUrl).pathname);
  const runUrl = page.url();

  await page.goto(taskUrl);
  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Editar" }).click();
  await expect(page).toHaveURL(/\/execucoes\/agendadas\/[^/]+\/editar$/);
  await page.getByRole("textbox", { name: "Título" }).fill(renamed);
  await page.getByRole("button", { name: "Salvar" }).click();
  // Salvar volta a thread da tarefa.
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await page.goto(taskUrl);
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();

  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Excluir" }).click();
  await page.getByRole("alertdialog", { name: "Excluir tarefa agendada" }).getByRole("button", { name: "Excluir" }).click();
  await expect(page).toHaveURL(listUrl);

  // A tarefa sai e deixa de disparar; a thread e a execucao ficam, e a thread vai para Finalizadas (ADR 0045).
  await page.goto(taskUrl);
  await expect(page.getByText("Tarefa agendada não encontrada.")).toBeVisible();
  await page.goto(runUrl);
  // Espera a execucao carregar de verdade: sem a resposta na conversa, "Carregando execução…" tambem passaria pelo toHaveCount(0).
  await expect(page.getByRole("list", { name: "Conversa da execução" })).toContainText("Resposta simulada do agente.");
  await expect(page.getByText("Execução não encontrada.")).toHaveCount(0);
  await page.goto(threadUrl);
  await expect(page.getByRole("button", { name: /^Situação: Finalizadas\./ })).toBeVisible();
});

test("a scheduled task is created, listed, run now, edited and deleted through the API, and never shows up in the task list", async ({ page, owner }) => {
  const name = `Resumo da manhã ${Date.now()}`;
  const body = {
    name,
    description: "Diga uma frase curta para começar o dia.",
    schedule: {
      mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "daily", interval: 1,
      weekdays: 0b0111110, monthDay: 2, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
    },
  };

  const created = await page.request.post(webUrl("/api/requests/scheduled"), { data: body, headers: { ...fromApp(), "idempotency-key": crypto.randomUUID() } });
  expect(created.status()).toBe(201);
  const { taskId } = (await created.json()) as { taskId: string };

  const listed = (await (await page.request.get(webUrl("/api/requests/scheduled"))).json()) as { id: string; name: string }[];
  expect(listed.map((task) => task.id)).toContain(taskId);
  const tracked = (await (await page.request.get(webUrl("/api/tasks/tracked"))).json()) as { name: string }[];
  expect(tracked.map((task) => task.name)).not.toContain(name);

  const started = await page.request.post(webUrl(`/api/requests/scheduled/${taskId}/runs`), { headers: fromApp() });
  expect(started.status()).toBe(202);
  // O 409 de quem ja tem execucao aberta e provado nos testes de integracao da API: aqui o worker pode ja ter fechado a execucao.

  const renamed = `${name} editado`;
  expect((await page.request.put(webUrl(`/api/requests/scheduled/${taskId}`), { headers: fromApp(), data: { ...body, name: renamed } })).status()).toBe(204);
  const detail = (await (await page.request.get(webUrl(`/api/requests/scheduled/${taskId}`))).json()) as { name: string; runs: unknown[] };
  expect(detail.name).toBe(renamed);
  expect(detail.runs).toHaveLength(1);

  expect((await page.request.delete(webUrl(`/api/requests/scheduled/${taskId}`), { headers: fromApp() })).status()).toBe(204);
  expect((await page.request.get(webUrl(`/api/requests/scheduled/${taskId}`))).status()).toBe(404);
});
