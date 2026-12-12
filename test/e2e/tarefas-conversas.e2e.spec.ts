import { expect } from "@playwright/test";
import { seedChatConversation, waitForRun, withAgentsStore } from "./agent-runs-seam";
import { createTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * A lista de Tarefas (`/[userId]/tarefas`) e so de pessoa (ticket #354, criterio 1): a conversa do `agents.db`, o trabalho de
 * agente e a tarefa agendada nunca viram linha dela. A conversa mora em Execucoes (`/[userId]/execucoes`): la ela entra no
 * historico, e o detalhe da execucao leva a pagina da conversa (`/conversas/<id>`). A conversa se planta pelas portas do worker
 * (`seedChatConversation`), porque a API do e2e sobe com a criacao antiga.
 */
const { test } = signedInTest(__filename);

test("a conversation that only exists in agents.db is no row of the task list, even with every drawer open", async ({ page, owner }) => {
  const title = `Conversa fora da lista ${Date.now()}`;
  const taskName = `Tarefa de pessoa ${Date.now()}`;
  const taskId = await createTaskThroughApi(page, { name: taskName, status: "todo" });
  const conversationId = await seedChatConversation(owner.id, { title, text: `Pergunta ${title}`, answer: "Foco em leitura.", finished: true });

  await page.goto(webUrl(`/${owner.id}/tarefas`));

  const list = page.getByRole("region", { name: "Lista de tarefas" });
  await expect(list.getByRole("link", { name: new RegExp(taskName) })).toHaveAttribute("href", `/${owner.id}/tarefas/${taskId}`);
  for (const drawer of [/Para depois/, /Finalizadas/]) {
    const toggle = list.getByRole("button", { name: drawer });
    if ((await toggle.count()) > 0 && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  }
  await expect(list.getByText(title)).toHaveCount(0);
  await expect(page.locator(`a[href$="/conversas/${conversationId}"]`)).toHaveCount(0);
  // O atalho das agendadas e de Execucoes, nao do cabecalho de Tarefas.
  await expect(page.getByRole("link", { name: "Tarefas agendadas" })).toHaveCount(0);
});

test("the conversation shows in the Execuções threads list and its thread opens the conversation page", async ({ page, owner }) => {
  const title = `Conversa no historico ${Date.now()}`;
  const text = `Qual e o plano de ${title}?`;
  const conversationId = await seedChatConversation(owner.id, { title, text, answer: "Foco em leitura.", finished: true });
  const taskReads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith(`/api/tasks/${conversationId}`)) taskReads.push(request.url());
  });

  await page.goto(webUrl(`/${owner.id}/execucoes`));
  const row = page.getByRole("link", { name: new RegExp(text.slice(0, 40)) }).first();
  // A lista e de threads: a conversa e a thread dela (o mesmo id), e a execucao esta dentro dela.
  await expect(row).toHaveAttribute("href", `/${owner.id}/execucoes/threads/${conversationId}`);
  await row.click();

  await page.getByRole("link", { name: "Abrir a conversa" }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/conversas/${conversationId}$`));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  expect(taskReads).toEqual([]);
});

test("the tasks screen has no agent row: a food generation request and a finished conversation sit beside a person's task, and only the task is a row", async ({ page, owner }) => {
  const taskName = `Tarefa de pessoa ${Date.now()}`;
  const taskId = await createTaskThroughApi(page, { name: taskName, status: "todo" });
  const conversationId = await seedChatConversation(owner.id, { title: `Conversa ao lado do pedido ${Date.now()}`, text: "Qual e o plano?", answer: "Foco em leitura.", finished: true });

  // Trabalho de agente de verdade: o alimento criado pela API abre uma execucao `food-generation` que o worker conclui.
  const created = await page.request.post(webUrl("/api/artifacts"), {
    data: { type: "food", data: { inputText: `alimento-http-arroz ${Date.now()}` } },
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });
  expect(created.status()).toBe(201);
  const foodRuns = () => withAgentsStore((store) => store.runs.list(owner.id, { kind: "food-generation" }));
  await expect.poll(async () => (await foodRuns()).length, { timeout: 15_000 }).toBe(1);
  const [foodRun] = await foodRuns();
  await waitForRun(foodRun.id, ["succeeded"]);

  const trackedQueries: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/tasks/tracked") trackedQueries.push(url.search);
  });
  await page.goto(webUrl(`/${owner.id}/tarefas`));

  const list = page.getByRole("region", { name: "Lista de tarefas" });
  await expect(list.getByRole("link", { name: new RegExp(taskName) })).toHaveAttribute("href", `/${owner.id}/tarefas/${taskId}`);
  for (const drawer of [/Para depois/, /Finalizadas/]) {
    const toggle = list.getByRole("button", { name: drawer });
    if ((await toggle.count()) > 0 && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  }

  // Cada linha da tela e uma tarefa de pessoa (as dos outros cenarios do arquivo tambem estao la): nenhum endereco leva a uma
  // conversa ou a uma execucao de agente.
  const hrefs = await list.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs.length).toBeGreaterThanOrEqual(1);
  for (const href of hrefs) expect(href).toMatch(new RegExp(`^/${owner.id}/tarefas/[0-9A-Za-z-]+$`));
  expect(hrefs).toContain(`/${owner.id}/tarefas/${taskId}`);
  expect(hrefs.some((href) => href?.includes(conversationId) || href?.includes(foodRun.id))).toBe(false);
  // A lista de tarefas acompanhadas nao filtra por executor: o app.db so tem tarefa de pessoa.
  expect(trackedQueries.length).toBeGreaterThan(0);
  for (const query of trackedQueries) expect(new URLSearchParams(query).has("actor")).toBe(false);
});
