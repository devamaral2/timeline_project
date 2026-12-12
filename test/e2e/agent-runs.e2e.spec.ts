import { expect, type Page } from "@playwright/test";
import { enqueueHeldRun, readRun, waitForRun } from "./agent-runs-seam";
import { signedInTest } from "./signed-in-test";
import { createProjectThroughApi, createTaskThroughApi } from "./task-api";
import { webUrl } from "./web-url";

/**
 * A tela dedicada de execucoes de agente (`/{userId}/execucoes`), com a pilha de verdade: web (dev), gateway de auth e API
 * em SQLite temporario. O worker de agentes tambem e o de verdade (processo a parte, `global-setup.ts`) e o modelo e o simulado
 * de `model-mocks.mjs` (`AGENT_SCRIPTS`: o roteiro de cada cenario sai de uma palavra no prompt); `agent-runs-seam.ts` so le o
 * `agents.db`. O stream SSE que a tela abre passa pelo `proxy.ts` e pelo rewrite do Next, pelo gateway e chega a API.
 */
const { test } = signedInTest(__filename);

const conversation = (page: Page) => page.getByRole("list", { name: "Conversa da execução" });

/** Abre a lista, inicia uma execucao pelo formulario e devolve o id dela (do link "Acompanhar"). */
async function startRunThroughForm(page: Page, userId: string, prompt: string, projectName?: string): Promise<string> {
  await page.goto(webUrl(`/${userId}/execucoes`));
  await page.getByLabel("O que o agente deve fazer").fill(prompt);
  if (projectName) await page.getByLabel("Projeto (opcional)").selectOption({ label: projectName });
  await page.getByRole("button", { name: "Iniciar execução" }).click();
  const confirmation = page.getByRole("status").filter({ hasText: "Execução criada" });
  await expect(confirmation).toContainText("na fila");
  const href = await confirmation.getByRole("link", { name: "Acompanhar" }).getAttribute("href");
  return href!.split("/").pop()!;
}

test("starting a run from the dedicated screen confirms at once, lists it with its project, and the project filter narrows the list", async ({ page, owner }) => {
  const stamp = Date.now();
  const projectName = `Casa ${stamp}`;
  const projectId = await createProjectThroughApi(page, projectName);
  const tied = `Organizar a casa ${stamp}`;
  const loose = `Pesquisar passagens ${stamp}`;
  const waiting = `Esperando na fila ${stamp}`;

  const tiedId = await startRunThroughForm(page, owner.id, tied, projectName);
  const looseId = await startRunThroughForm(page, owner.id, loose);
  await enqueueHeldRun(owner.id, waiting);

  // O que foi gravado: execucao do usuario, ligada ao projeto so a primeira (o worker pode ja ter começado a rodar).
  expect((await readRun(tiedId)).run).toMatchObject({ userId: owner.id, projectId });
  expect((await readRun(looseId)).run).toMatchObject({ userId: owner.id, projectId: null });

  const list = page.getByRole("list", { name: "Lista de execuções" });
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  const tiedRow = list.getByRole("listitem").filter({ hasText: tied });
  await expect(tiedRow.getByLabel(projectName)).toBeVisible();
  await expect(list.getByRole("listitem").filter({ hasText: loose })).toBeVisible();
  // Uma execucao que espera na fila (o worker nao a pega) aparece como tal.
  await expect(list.getByRole("listitem").filter({ hasText: waiting }).getByText("Na fila", { exact: true })).toBeVisible();

  // O filtro por projeto mora no menu da barra, como nas outras listas: tocar na aba atual o abre.
  await page.getByRole("navigation", { name: "Navegação inferior" }).getByRole("link", { name: "Execuções" }).click();
  const menu = page.getByRole("region", { name: "Opções de execuções" });
  await menu.getByRole("button", { name: projectName }).click();
  await expect(list.getByRole("listitem").filter({ hasText: tied })).toBeVisible();
  await expect(list.getByRole("link", { name: loose })).toHaveCount(0);
  await menu.getByRole("button", { name: "Limpar filtros" }).click();
  await expect(list.getByRole("link", { name: loose })).toBeVisible();
});

test("a run followed live through SSE shows each update as the worker writes it, and a reload rebuilds it from the cursor with nothing lost or repeated", async ({ page, owner }) => {
  // O roteiro `agente-ao-vivo`: 3 s ate a ferramenta, depois o texto em tres pedacos com 6 s entre eles; so os dois primeiros passam dos 400 caracteres em que o worker grava o rascunho.
  const prompt = `agente-ao-vivo ${Date.now()}`;
  const runId = await startRunThroughForm(page, owner.id, prompt);

  // A resposta do stream pelo caminho inteiro (proxy.ts, rewrite do Next, gateway de auth, API): SSE de verdade, sem compressao.
  const firstStream = page.waitForResponse((response) => /\/api\/agent-runs\/[^/]+\/stream/.test(response.url()));
  await page.getByRole("link", { name: "Acompanhar" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes/${runId}`));
  const streamResponse = await firstStream;
  expect(streamResponse.status()).toBe(200);
  expect(streamResponse.headers()["content-type"]).toContain("text/event-stream");
  expect(streamResponse.headers()["content-encoding"]).toBeUndefined();
  await expect(conversation(page).getByText(prompt)).toBeVisible();
  await expect(page.getByText("Ao vivo")).toBeVisible();
  // O prompt do sistema e do agente: a API nao o envia.
  await expect(page.getByText("You are the assistant of a personal timeline app")).toHaveCount(0);

  // Ao vivo e estrito: o que o worker grava aparece com a tela aberta, sem recarregar (um proxy que guardasse o corpo falharia aqui).
  await expect(conversation(page).getByText("create_task")).toBeVisible();
  await expect(conversation(page).getByText("concluída")).toBeVisible();
  await expect(conversation(page).getByText("Segunda e terça:")).toBeVisible();
  await expect(conversation(page).getByText("Quarta e quinta:")).toHaveCount(0);

  // Recarregar no meio (o segundo pedaco so chega 6 s depois): a conversa volta inteira pelas paginas e o stream reabre pelo cursor.
  const streamAfterReload = page.waitForRequest((request) => /\/api\/agent-runs\/[^/]+\/stream\?after=\d+/.test(request.url()));
  await page.reload();
  const reopened = await streamAfterReload;
  expect(Number(new URL(reopened.url()).searchParams.get("after"))).toBeGreaterThanOrEqual(4);
  await expect(conversation(page).getByText(prompt)).toHaveCount(1);
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await expect(conversation(page).getByText("create_task")).toHaveCount(1);
  await expect(page.getByText("Ao vivo")).toBeVisible();

  // O que chega depois do recarregamento continua de onde parou: o rascunho reconstruido recebe o pedaco novo, sem repetir o
  // que ja tinha, e a mensagem final o substitui.
  await expect(conversation(page).getByText("Quarta e quinta:")).toBeVisible();
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await expect(page.getByText("Ao vivo")).toBeVisible();
  await expect(conversation(page).getByText("Fim do plano.")).toBeVisible();
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Concluída")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar execução" })).toHaveCount(0);
  // O fim fecha o stream: nenhuma outra conexao e aberta por reconexao automatica.
  await expect(page.getByText("Ao vivo")).toHaveCount(0);
  expect((await readRun(runId)).run?.status).toBe("succeeded");

  // Abrir a execucao ja terminada de novo remonta a conversa so pelas paginas (sem stream, o 204 nunca aparece).
  const streams: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/stream")) streams.push(request.url()); });
  await page.reload();
  await expect(conversation(page).getByText("Fim do plano.")).toHaveCount(1);
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await expect(conversation(page).getByText("Quarta e quinta:")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Concluída")).toBeVisible();
  expect(streams).toEqual([]);
});

test("cancelling a running run shows the request with the worst-case wait until the worker stops it, and a queued run stops at once", async ({ page, owner }) => {
  // O roteiro `agente-trava`: o modelo nunca responde, a execucao so acaba quando o worker a aborta.
  const runId = await startRunThroughForm(page, owner.id, `agente-trava ${Date.now()}`);
  await waitForRun(runId, ["running"]);
  await page.getByRole("link", { name: "Acompanhar" }).click();
  await expect(page.getByText("Ao vivo")).toBeVisible();

  await page.getByRole("button", { name: "Cancelar execução" }).click();

  // Outro processo roda a execucao: a API so grava o pedido, e a tela diz "pedido" com a espera maxima da API (a consulta do cancelamento do worker, 2 s no e2e).
  await expect(page.getByText(/Cancelamento pedido\. O agente para em até 2 s\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelamento pedido" })).toBeDisabled();

  // O worker enxerga o pedido na consulta do cancelamento, aborta a chamada ao modelo e fecha como cancelada: o stream traz o fim e a tela muda.
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Cancelada")).toBeVisible();
  await expect(page.getByRole("button", { name: /Cancel/ })).toHaveCount(0);
  const stored = await readRun(runId);
  expect(stored.run?.status).toBe("cancelled");
  expect(stored.job?.cancelRequested).toBe(true);

  // Na fila nao ha processo a esperar: cancela na hora (a execucao esta retida: o worker nao a pega).
  const queuedId = await enqueueHeldRun(owner.id, `Nunca vai rodar ${Date.now()}`);
  await page.goto(webUrl(`/${owner.id}/execucoes/${queuedId}`));
  await page.getByRole("button", { name: "Cancelar execução" }).click();
  await expect(page.getByText("Execução cancelada.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Cancelada")).toBeVisible();
  expect((await readRun(queuedId)).run?.status).toBe("cancelled");
});

test("the tasks and artifacts a run created are listed on its screen with links that open them", async ({ page, owner }) => {
  // O roteiro `agente-cria-registros`: 5 s depois, o agente chama create_task e create_artifact pela capability de dominio do
  // worker, que grava no app.db ja ligado a execucao (`created_by_run_id`), com o nome do carimbo do prompt.
  const stamp = Date.now();
  const runId = await startRunThroughForm(page, owner.id, `agente-cria-registros ${stamp}`);
  const taskName = `Tarefa do agente ${stamp}`;
  const noteName = `Artefato do agente ${stamp}`;
  const otherTask = `Tarefa de outra origem ${stamp}`;
  await createTaskThroughApi(page, { name: otherTask, status: "todo" });

  await page.goto(webUrl(`/${owner.id}/execucoes/${runId}`));
  await expect(page.getByText("Nenhuma tarefa criada por esta execução.")).toBeVisible();

  // O worker grava no app.db e o log avisa que a ferramenta acabou: a tela relê o detalhe sem recarregar (nem navegar).
  const taskLink = page.getByRole("link", { name: new RegExp(taskName) });
  const noteLink = page.getByRole("link", { name: new RegExp(noteName) });
  await expect(taskLink).toBeVisible();
  await expect(noteLink).toBeVisible();
  // So o que ESTA execucao criou: outra tarefa do usuario nao entra.
  await expect(page.getByRole("link", { name: new RegExp(otherTask) })).toHaveCount(0);
  expect((await waitForRun(runId)).status).toBe("succeeded");

  const taskHref = await taskLink.getAttribute("href");
  const noteHref = await noteLink.getAttribute("href");
  await taskLink.click();
  await expect(page).toHaveURL(webUrl(taskHref!));
  await expect(page.getByRole("heading", { level: 1, name: taskName })).toBeVisible();

  await page.goBack();
  await page.getByRole("link", { name: new RegExp(noteName) }).click();
  await expect(page).toHaveURL(webUrl(noteHref!));
  await expect(page.getByRole("heading", { level: 1, name: noteName })).toBeVisible();
});

test("agent runs stay off the task list and the agenda, and the Execuções tab leads to their own screen", async ({ page, owner }) => {
  const prompt = `Só aparece na tela de execuções ${Date.now()}`;
  const runId = await startRunThroughForm(page, owner.id, prompt);
  await waitForRun(runId);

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
  const runId = await startRunThroughForm(page, owner.id, `Segredo do dono ${Date.now()}`);
  await otherPage.goto(webUrl(`/${other.id}/execucoes/${runId}`));
  await expect(otherPage.getByText("Execução não encontrada.")).toBeVisible();
});
