import { expect, type Page } from "@playwright/test";
import { appendUpdates, assistantMessage, claimRun, finishRun, linkCreatedRecords, readRun } from "./agent-runs-seam";
import { signedInTest } from "./signed-in-test";
import { createNoteThroughApi, createProjectThroughApi, createTaskThroughApi } from "./task-api";
import { webUrl } from "./web-url";

/**
 * O assistente (`/{userId}/assistente`) e o historico de execucoes de agente (`/{userId}/execucoes`), com a pilha de
 * verdade: web (dev), gateway de auth e API em SQLite temporario. Nao ha worker nem modelo no e2e: `agent-runs-seam.ts` faz o
 * papel do worker pelo `agents.db`, e o stream SSE que a tela abre passa pelo `proxy.ts` e pelo rewrite do Next, pelo
 * gateway e chega a API. Cada turno da conversa e uma execucao.
 */
const { test } = signedInTest(__filename);

const SHOTS = "/tmp/claude-1000/s/686408616634/scratchpad/fe";

const conversation = (page: Page) => page.getByRole("list", { name: "Conversa da execução" });
const heading = (page: Page) => page.getByRole("heading", { level: 1 }).locator("..");

/** Abre o assistente, manda uma mensagem (com o projeto, se houver) e devolve o id da execucao que ela abriu. */
async function startRunThroughAssistant(page: Page, userId: string, prompt: string, projectName?: string): Promise<string> {
  await page.goto(webUrl(`/${userId}/assistente`));
  // A conversa fica no navegador: cada chamada comeca uma nova, para o turno sempre ser o "Turno 1".
  await page.getByRole("button", { name: "Nova conversa" }).click();
  if (projectName) {
    await expect(page.getByRole("option", { name: projectName })).toBeAttached();
    await page.getByLabel("Projeto da execução").selectOption({ label: projectName });
  }
  await page.getByLabel("Mensagem para o assistente").fill(prompt);
  await page.getByRole("button", { name: "Enviar" }).click();
  const turn = page.getByRole("region", { name: "Turno 1" });
  await expect(turn.getByText(prompt)).toBeVisible();
  const href = await turn.getByRole("link", { name: "Ver execução completa" }).getAttribute("href");
  return href!.split("/").pop()!;
}

/** Abre a execucao pelo endereco dela (a lista nao tem mais o formulario que levava a ela). */
const openRun = (page: Page, userId: string, runId: string) => page.goto(webUrl(`/${userId}/execucoes/${runId}`));

test("sending from the assistant confirms at once, lists the run in the history with its project, and the project filter narrows the list", async ({ page, owner }) => {
  const stamp = Date.now();
  const projectName = `Casa ${stamp}`;
  const projectId = await createProjectThroughApi(page, projectName);
  const tied = `Organizar a casa ${stamp}`;
  const loose = `Pesquisar passagens ${stamp}`;

  const tiedId = await startRunThroughAssistant(page, owner.id, tied, projectName);
  const looseId = await startRunThroughAssistant(page, owner.id, loose);

  // O que foi gravado: execucao na fila, do usuario, ligada ao projeto so a primeira.
  expect((await readRun(tiedId)).run).toMatchObject({ status: "queued", userId: owner.id, projectId });
  expect((await readRun(looseId)).run).toMatchObject({ status: "queued", projectId: null });

  // O historico: o botao do assistente leva a ele, e as duas estao la, na fila.
  await page.getByRole("link", { name: /Histórico de execuções/ }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  const running = page.getByRole("region", { name: "Execuções em andamento" });
  await expect(running.getByRole("link", { name: tied })).toContainText("Na fila");
  await expect(running.getByRole("link", { name: loose })).toBeVisible();

  // O filtro por projeto mora no menu da barra, como nas outras listas: tocar na aba atual o abre.
  await page.getByRole("navigation", { name: "Navegação inferior" }).getByRole("link", { name: "Execuções" }).click();
  const menu = page.getByRole("region", { name: "Opções de execuções" });
  await menu.getByRole("button", { name: projectName }).click();
  await expect(page.getByRole("link", { name: tied })).toBeVisible();
  await expect(page.getByRole("link", { name: loose })).toHaveCount(0);
  await menu.getByRole("button", { name: "Limpar filtros" }).click();
  await expect(page.getByRole("link", { name: loose })).toBeVisible();
});

test("the assistant shows the answer live as the worker writes it, and a reload rebuilds the conversation from the saved thread", async ({ page, owner }) => {
  const prompt = `Monte o plano da semana ${Date.now()}`;
  // O fluxo de verdade: a mensagem abre a execucao, e o worker (a costura) a pega depois.
  const runId = await startRunThroughAssistant(page, owner.id, prompt);
  const fence = await claimRun(runId);
  const turn = page.getByRole("region", { name: "Turno 1" });
  await appendUpdates(runId, fence, [
    { type: "message", payload: { message: { role: "system", content: "segredo do prompt" } } },
    { type: "message", payload: { message: { role: "user", content: prompt } } },
  ]);
  await expect(page.getByText("segredo do prompt")).toHaveCount(0);

  // Ao vivo e estrito: o texto entra no log com a tela ja aberta e aparece sem recarregar.
  await appendUpdates(runId, fence, [{ type: "text", payload: { delta: "Segunda e terça: " } }]);
  await expect(turn.getByText("Segunda e terça:")).toBeVisible();
  await appendUpdates(runId, fence, [{ type: "tool.started", payload: { toolCallId: "call-1", name: "create_task", args: {} } }]);
  await page.getByRole("tab", { name: /Processo/ }).click();
  const process = page.getByRole("region", { name: "Processo do turno 1" });
  await expect(process.getByText("create_task")).toBeVisible();
  await expect(process.getByText("em andamento")).toBeVisible();
  await page.getByRole("tab", { name: "Conversa" }).click();

  // Recarregar no meio: o turno volta do navegador, o log vem pelas paginas e o stream reabre pelo cursor.
  const streamAfterReload = page.waitForRequest((request) => /\/api\/agent-runs\/[^/]+\/stream\?after=\d+/.test(request.url()));
  await page.reload();
  const reopened = await streamAfterReload;
  expect(Number(new URL(reopened.url()).searchParams.get("after"))).toBeGreaterThanOrEqual(4);
  await expect(turn.getByText(prompt)).toHaveCount(1);
  await expect(turn.getByText("Segunda e terça:")).toHaveCount(1);

  // O que chega depois do recarregamento continua de onde parou: o texto soma ao rascunho e a mensagem o substitui.
  await appendUpdates(runId, fence, [{ type: "text", payload: { delta: "revisar o orçamento." } }]);
  await expect(turn.getByText("Segunda e terça: revisar o orçamento.")).toBeVisible();
  await appendUpdates(runId, fence, [
    { type: "tool.finished", payload: { toolCallId: "call-1", name: "create_task", isError: false } },
    assistantMessage("Segunda e terça: revisar o orçamento."),
  ]);
  await finishRun(fence, { status: "succeeded", result: { text: "feito" } });
  await expect(turn.getByText("Segunda e terça: revisar o orçamento.")).toHaveCount(1);
  await expect(turn.getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Parar" })).toHaveCount(0);

  await page.screenshot({ path: `${SHOTS}/assistente-resposta.png` });
});

test("a run followed live through SSE shows each update as it is written, and a reload rebuilds it from the cursor with nothing lost or repeated", async ({ page, owner }) => {
  const prompt = `Monte o plano da semana ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);
  const fence = await claimRun(runId);
  // O que o worker grava ao comecar: o prompt do sistema (a API nao o envia) e o pedido da pessoa.
  await appendUpdates(runId, fence, [
    { type: "message", payload: { message: { role: "system", content: "segredo do prompt" } } },
    { type: "message", payload: { message: { role: "user", content: prompt } } },
  ]);

  // A resposta do stream pelo caminho inteiro (proxy.ts, rewrite do Next, gateway de auth, API): SSE de verdade, sem compressao.
  const firstStream = page.waitForResponse((response) => /\/api\/agent-runs\/[^/]+\/stream/.test(response.url()));
  await page.getByRole("link", { name: "Ver execução completa" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes/${runId}`));
  const streamResponse = await firstStream;
  expect(streamResponse.status()).toBe(200);
  expect(streamResponse.headers()["content-type"]).toContain("text/event-stream");
  expect(streamResponse.headers()["content-encoding"]).toBeUndefined();
  await expect(conversation(page).getByText(prompt)).toBeVisible();
  await expect(page.getByText("Ao vivo")).toBeVisible();
  await expect(page.getByText("segredo do prompt")).toHaveCount(0);

  // Ao vivo e estrito: o texto entra no log com a tela ja aberta e aparece sem recarregar (um proxy que guardasse o corpo falharia aqui).
  await appendUpdates(runId, fence, [{ type: "text", payload: { delta: "Segunda e terça: " } }]);
  await expect(conversation(page).getByText("Segunda e terça:")).toBeVisible();
  await appendUpdates(runId, fence, [{ type: "tool.started", payload: { toolCallId: "call-1", name: "create_task", args: {} } }]);
  await page.getByRole("tab", { name: /Processo/ }).click();
  await expect(page.getByRole("list", { name: "Processo da execução" }).getByText("create_task")).toBeVisible();
  await expect(page.getByRole("list", { name: "Processo da execução" }).getByText("em andamento")).toBeVisible();
  await page.getByRole("tab", { name: "Conversa" }).click();

  // Recarregar no meio: a conversa volta inteira pelas paginas e o stream reabre pelo cursor.
  const streamAfterReload = page.waitForRequest((request) => /\/api\/agent-runs\/[^/]+\/stream\?after=\d+/.test(request.url()));
  await page.reload();
  const reopened = await streamAfterReload;
  expect(Number(new URL(reopened.url()).searchParams.get("after"))).toBeGreaterThanOrEqual(4);
  await expect(conversation(page).getByText(prompt)).toHaveCount(1);
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await page.getByRole("tab", { name: /Processo/ }).click();
  await expect(page.getByRole("list", { name: "Processo da execução" }).getByText("create_task")).toHaveCount(1);
  await page.getByRole("tab", { name: "Conversa" }).click();
  await expect(page.getByText("Ao vivo")).toBeVisible();

  // O que chega depois do recarregamento continua de onde parou: o texto soma ao rascunho e a mensagem o substitui.
  await appendUpdates(runId, fence, [{ type: "text", payload: { delta: "revisar o orçamento." } }]);
  await expect(conversation(page).getByText("Segunda e terça: revisar o orçamento.")).toBeVisible();
  await appendUpdates(runId, fence, [
    { type: "tool.finished", payload: { toolCallId: "call-1", name: "create_task", isError: false } },
    assistantMessage("Segunda e terça: revisar o orçamento."),
  ]);
  await expect(conversation(page).getByText("Segunda e terça: revisar o orçamento.")).toHaveCount(1);
  await page.getByRole("tab", { name: /Processo/ }).click();
  await expect(page.getByRole("list", { name: "Processo da execução" }).getByText("concluída")).toBeVisible();
  await page.getByRole("tab", { name: "Conversa" }).click();

  await finishRun(fence, { status: "succeeded", result: { text: "feito" } });
  await expect(heading(page).getByText("Concluída")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar execução" })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/execucao-detalhe.png` });
  // O fim fecha o stream: nenhuma outra conexao e aberta por reconexao automatica.
  await expect(page.getByText("Ao vivo")).toHaveCount(0);

  // Abrir a execucao ja terminada de novo remonta a conversa so pelas paginas (sem stream, o 204 nunca aparece).
  const streams: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/stream")) streams.push(request.url()); });
  await page.reload();
  await expect(conversation(page).getByText("Segunda e terça: revisar o orçamento.")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Concluída")).toBeVisible();
  expect(streams).toEqual([]);
});

test("cancelling a running run shows the request with the worst-case wait until the worker stops it, and a queued run stops at once", async ({ page, owner }) => {
  const runId = await startRunThroughAssistant(page, owner.id, `Rodar por muito tempo ${Date.now()}`);
  const fence = await claimRun(runId);
  await openRun(page, owner.id, runId);
  await expect(page.getByText("Ao vivo")).toBeVisible();

  await page.getByRole("button", { name: "Cancelar execução" }).click();

  // Outro processo roda a execucao: a API so grava o pedido, e a tela diz "pedido" com a espera maxima da API (um terco do lease).
  await expect(page.getByText(/Cancelamento pedido\. O agente para em até 20 s\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelamento pedido" })).toBeDisabled();
  expect((await readRun(runId)).job?.cancelRequested).toBe(true);
  expect((await readRun(runId)).run?.status).toBe("running");

  // O worker enxerga o pedido no heartbeat, aborta e fecha como cancelada: o stream traz o fim e a tela muda.
  await finishRun(fence, { status: "cancelled" });
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Cancelada")).toBeVisible();
  await expect(page.getByRole("button", { name: /Cancel/ })).toHaveCount(0);
  expect((await readRun(runId)).run?.status).toBe("cancelled");

  // Na fila nao ha processo a esperar: cancela na hora.
  const queuedId = await startRunThroughAssistant(page, owner.id, `Nunca vai rodar ${Date.now()}`);
  await openRun(page, owner.id, queuedId);
  await page.getByRole("button", { name: "Cancelar execução" }).click();
  await expect(page.getByText("Execução cancelada.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Cancelada")).toBeVisible();
  expect((await readRun(queuedId)).run?.status).toBe("cancelled");
});

test("the tasks and artifacts a run created are listed on its screen with links that open them", async ({ page, owner }) => {
  const stamp = Date.now();
  const runId = await startRunThroughAssistant(page, owner.id, `Criar o que for preciso ${stamp}`);
  const taskName = `Tarefa do agente ${stamp}`;
  const noteName = `Artefato do agente ${stamp}`;
  const otherTask = `Tarefa de outra origem ${stamp}`;
  const taskId = await createTaskThroughApi(page, { name: taskName, status: "todo" });
  const noteId = await createNoteThroughApi(page, noteName, "Texto escrito pelo agente.");
  await createTaskThroughApi(page, { name: otherTask, status: "todo" });

  const fence = await claimRun(runId);
  await page.goto(webUrl(`/${owner.id}/execucoes/${runId}`));
  await expect(page.getByRole("heading", { name: /Produziu/ })).toHaveCount(0);

  // O agente grava no app.db e o log avisa que a ferramenta acabou: a tela relê o detalhe sem recarregar.
  await linkCreatedRecords(runId, { taskIds: [taskId], artifactIds: [noteId] });
  await appendUpdates(runId, fence, [
    { type: "tool.started", payload: { toolCallId: "call-1", name: "create_task", args: {} } },
    { type: "tool.finished", payload: { toolCallId: "call-1", name: "create_task", isError: false } },
  ]);
  const taskLink = page.getByRole("link", { name: new RegExp(taskName) });
  const noteLink = page.getByRole("link", { name: new RegExp(noteName) });
  await expect(taskLink).toBeVisible();
  await expect(noteLink).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(otherTask) })).toHaveCount(0);

  await taskLink.click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/tarefas/${taskId}`));
  await expect(page.getByRole("heading", { level: 1, name: taskName })).toBeVisible();

  await page.goBack();
  await page.getByRole("link", { name: new RegExp(noteName) }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/notas/${noteId}`));
  await expect(page.getByRole("heading", { level: 1, name: noteName })).toBeVisible();

  await finishRun(fence, { status: "succeeded" });
});

test("agent runs stay off the task list and the agenda, and the Execuções tab leads to their own screen", async ({ page, owner }) => {
  const prompt = `Só aparece na tela de execuções ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);
  const fence = await claimRun(runId);
  await finishRun(fence, { status: "succeeded" });

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(page.getByRole("navigation", { name: "Navegação inferior" })).toBeVisible();
  await expect(page.getByText(prompt)).toHaveCount(0);
  await page.goto(webUrl(`/${owner.id}`));
  await expect(page.getByRole("button", { name: "Buscar e criar" })).toBeVisible();
  await expect(page.getByText(prompt)).toHaveCount(0);

  await page.getByRole("navigation", { name: "Navegação inferior" }).getByRole("link", { name: "Execuções" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await expect(page.getByRole("link", { name: prompt })).toBeVisible();
});

test("another user cannot open a run that is not theirs", async ({ page, otherPage, owner, other }) => {
  const runId = await startRunThroughAssistant(page, owner.id, `Segredo do dono ${Date.now()}`);
  await otherPage.goto(webUrl(`/${other.id}/execucoes/${runId}`));
  await expect(otherPage.getByText("Execução não encontrada.")).toBeVisible();
});

test("the history splits finished runs by situation and a change made on the row survives a reload", async ({ page, owner }) => {
  const prompt = `Revisar depois ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);
  const fence = await claimRun(runId);
  await appendUpdates(runId, fence, [{ type: "message", payload: { message: { role: "user", content: prompt } } }, assistantMessage("Feito.")]);
  await finishRun(fence, { status: "succeeded" });

  await page.goto(webUrl(`/${owner.id}/execucoes`));
  const toReview = page.getByRole("region", { name: "Para revisão" });
  await expect(toReview.getByRole("link", { name: prompt })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/historico.png` });

  await toReview.getByRole("button", { name: new RegExp(`Mudar a condição de “${prompt}”`) }).click();
  await page.getByRole("menuitemradio", { name: "Revisadas" }).click();
  await expect(page.getByRole("region", { name: "Para revisão" }).getByRole("link", { name: prompt })).toHaveCount(0);

  await page.reload();
  // A gaveta das revisadas vem recolhida: abre para ver a execucao.
  const reviewed = page.getByRole("region", { name: "Revisadas" });
  await reviewed.getByRole("button", { name: /Revisadas/ }).click();
  await expect(reviewed.getByRole("link", { name: prompt })).toBeVisible();
});

test("the scheduled tasks live inside the runs area: create, open the detail and edit it without leaving /execucoes/agendadas", async ({ page, owner }) => {
  const name = `Resumo agendado ${Date.now()}`;
  await page.goto(webUrl(`/${owner.id}/execucoes/agendadas/nova`));
  await page.getByRole("textbox", { name: "Título" }).fill(name);
  await page.getByRole("textbox", { name: "Instrução" }).fill("Diga uma frase curta para começar o dia.");
  await page.getByRole("button", { name: "Salvar" }).click();

  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/agendadas/[^/]+$`));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Executar agora" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Voltar para Agendadas" })).toHaveAttribute("href", `/${owner.id}/execucoes/agendadas`);
  await page.screenshot({ path: `${SHOTS}/agendada-detalhe.png` });

  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Editar" }).click();
  await expect(page).toHaveURL(/\/execucoes\/agendadas\/[^/]+\/editar$/);
  const renamed = `${name} editado`;
  await page.getByRole("textbox", { name: "Título" }).fill(renamed);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();
});

test("the Execuções screen links to the scheduled tasks, and a list the API does not serve yet warns instead of saying there is none", async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("link", { name: "Tarefas agendadas" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes/agendadas`));
  // GET /api/requests/scheduled ainda nao existe (S26): a tela avisa, e o resto (Nova agendada) continua a mao.
  await expect(page.locator("main").getByRole("alert")).toContainText("Não foi possível carregar as tarefas agendadas.");
  await expect(page.getByRole("link", { name: "Nova agendada" })).toBeVisible();
});
