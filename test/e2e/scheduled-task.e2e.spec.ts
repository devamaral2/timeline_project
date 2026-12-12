import { expect } from "@playwright/test";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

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
 * S26: a tarefa agendada passou para o `agents.db` e saiu da lista de tarefas (`/tarefas`, `/api/tasks/tracked`). O que esta spec
 * provava pela tela de tarefas (criar no formulario, abrir pela lista, o detalhe `/tarefas/<id>`, excluir e voltar a lista)
 * volta no S29b, que leva a tarefa agendada para a area `/execucoes/agendadas` (a criacao, o detalhe e a edicao la ja
 * estao em `agent-runs.e2e.spec.ts`). Aqui o ciclo e provado na API, com a sessao do navegador.
 */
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

  const created = await page.request.post(webUrl("/api/requests/scheduled"), { data: body, headers: { "idempotency-key": crypto.randomUUID() } });
  expect(created.status()).toBe(201);
  const { taskId } = (await created.json()) as { taskId: string };

  const listed = (await (await page.request.get(webUrl("/api/requests/scheduled"))).json()) as { id: string; name: string }[];
  expect(listed.map((task) => task.id)).toContain(taskId);
  const tracked = (await (await page.request.get(webUrl("/api/tasks/tracked"))).json()) as { name: string }[];
  expect(tracked.map((task) => task.name)).not.toContain(name);

  const started = await page.request.post(webUrl(`/api/requests/scheduled/${taskId}/runs`));
  expect(started.status()).toBe(202);
  // O 409 de quem ja tem execucao aberta e provado nos testes de integracao da API: aqui o worker pode ja ter fechado a execucao.

  const renamed = `${name} editado`;
  expect((await page.request.put(webUrl(`/api/requests/scheduled/${taskId}`), { data: { ...body, name: renamed } })).status()).toBe(204);
  const detail = (await (await page.request.get(webUrl(`/api/requests/scheduled/${taskId}`))).json()) as { name: string; runs: unknown[] };
  expect(detail.name).toBe(renamed);
  expect(detail.runs).toHaveLength(1);

  expect((await page.request.delete(webUrl(`/api/requests/scheduled/${taskId}`))).status()).toBe(204);
  expect((await page.request.get(webUrl(`/api/requests/scheduled/${taskId}`))).status()).toBe(404);
});
