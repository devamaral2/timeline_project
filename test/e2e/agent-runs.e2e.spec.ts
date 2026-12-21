import { expect, type Page } from "@playwright/test";
import { enqueueHeldRun, readRun, waitForRun } from "./agent-runs-seam";
import { signedInTest } from "./signed-in-test";
import { createProjectThroughApi, createTaskThroughApi } from "./task-api";
import { webUrl } from "./web-url";

/**
 * O assistente (`/{userId}/assistente`) e o historico de execucoes de agente (`/{userId}/execucoes`), com a pilha de
 * verdade: web (dev), gateway de auth e API em SQLite temporario. O worker de agentes tambem e o de verdade (processo a
 * parte, `global-setup.ts`) e o modelo e o simulado de `model-mocks.mjs` (`AGENT_SCRIPTS`: o roteiro de cada cenario sai de
 * uma palavra no prompt); `agent-runs-seam.ts` so le o `agents.db`. Cada turno da conversa e uma execucao. O stream SSE
 * que as telas abrem passa pelo `proxy.ts` e pelo rewrite do Next, pelo gateway e chega a API.
 */
const { test } = signedInTest(__filename, { model: true });

const conversation = (page: Page) => page.getByRole("list", { name: "Conversa da execução" });
const heading = (page: Page) => page.getByRole("heading", { level: 1 }).locator("..");
const process = (page: Page) => page.getByRole("list", { name: "Processo da execução" });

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

const turn = (page: Page) => page.getByRole("region", { name: "Turno 1" });

test("sending from the assistant confirms at once, lists the run in the history with its project, and the project filter narrows the list", async ({ page, owner }) => {
  const stamp = Date.now();
  const projectName = `Casa ${stamp}`;
  const projectId = await createProjectThroughApi(page, projectName);
  const tied = `agente-rapido Organizar a casa ${stamp}`;
  const loose = `agente-rapido Pesquisar passagens ${stamp}`;
  const waiting = `Esperando na fila ${stamp}`;

  const tiedId = await startRunThroughAssistant(page, owner.id, tied, projectName);
  const looseId = await startRunThroughAssistant(page, owner.id, loose);
  await enqueueHeldRun(owner.id, waiting);

  // O que foi gravado: execucao do usuario, ligada ao projeto so a primeira (o worker pode ja ter comecado a rodar).
  expect((await readRun(tiedId)).run).toMatchObject({ userId: owner.id, projectId });
  // Toda execucao tem projeto: a que nao escolheu o seu leva o padrao da pessoa (o projeto pessoal, ja escolhido no assistente).
  expect((await readRun(looseId)).run).toMatchObject({ userId: owner.id, projectId: expect.any(String) });
  expect((await readRun(looseId)).run.projectId).not.toBe(projectId);

  // As threads: o botao do assistente leva a lista; uma execucao que espera na fila (o worker nao a pega) e uma thread "Na fila".
  await page.getByRole("link", { name: /Histórico de execuções/ }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await expect(page.getByRole("link", { name: waiting })).toContainText("Na fila");
  await expect(page.getByRole("link", { name: tied })).toBeVisible();
  await expect(page.getByRole("link", { name: loose })).toBeVisible();

  // O filtro por projeto mora na gaveta de filtros da barra inferior (tocar de novo na aba marcada, a Agenda, a abre): a ficha
  // do projeto deixa so a thread dele.
  await page.getByRole("navigation", { name: "Navegação inferior" }).getByRole("link", { name: "Agenda" }).click();
  const menu = page.getByRole("region", { name: "Opções de execuções" });
  await menu.getByRole("group", { name: "Projeto" }).getByRole("button", { name: projectName, exact: true }).click();
  await expect(page.getByRole("link", { name: tied })).toBeVisible();
  await expect(page.getByRole("link", { name: loose })).toHaveCount(0);
  await expect(page.getByRole("link", { name: waiting })).toHaveCount(0);
  await menu.getByRole("button", { name: "Limpar filtros" }).click();
  await expect(page.getByRole("link", { name: loose })).toBeVisible();
});

test("the assistant shows the answer live as the worker writes it, and a reload rebuilds the conversation from the saved thread", async ({ page, owner }) => {
  // O roteiro `agente-ao-vivo`: 3 s ate a ferramenta, depois o texto em tres pedacos com 6 s entre eles.
  const prompt = `agente-ao-vivo ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);

  // Ao vivo e estrito: o que o worker grava aparece no turno com a tela aberta, sem recarregar.
  await expect(turn(page).getByText("Segunda e terça:")).toBeVisible();
  await expect(turn(page).getByText("Quarta e quinta:")).toHaveCount(0);
  await page.getByRole("tab", { name: /Processo/ }).click();
  await expect(page.getByRole("region", { name: "Processo do turno 1" }).getByText("create_task")).toBeVisible();
  await page.getByRole("tab", { name: "Conversa" }).click();

  // Recarregar no meio: o turno volta do navegador, o log vem pelas paginas e o stream reabre pelo cursor.
  const streamAfterReload = page.waitForRequest((request) => /\/api\/agent-runs\/[^/]+\/stream\?after=\d+/.test(request.url()));
  await page.reload();
  const reopened = await streamAfterReload;
  expect(Number(new URL(reopened.url()).searchParams.get("after"))).toBeGreaterThanOrEqual(4);
  await expect(turn(page).getByText(prompt)).toHaveCount(1);
  await expect(turn(page).getByText("Segunda e terça:")).toHaveCount(1);

  // O que chega depois do recarregamento continua de onde parou: sem repetir o que ja tinha, e a mensagem final o substitui.
  await expect(turn(page).getByText("Quarta e quinta:")).toBeVisible();
  await expect(turn(page).getByText("Segunda e terça:")).toHaveCount(1);
  await expect(turn(page).getByText("Fim do plano.")).toBeVisible();
  expect((await waitForRun(runId)).status).toBe("succeeded");
  await expect(page.getByRole("button", { name: "Parar" })).toHaveCount(0);

  // A conversa continua de pe depois de terminar: recarregar de novo a monta so pelas paginas.
  await page.reload();
  await expect(turn(page).getByText("Fim do plano.")).toHaveCount(1);
});

test("the Parar button of the assistant cancels the turn that is running", async ({ page, owner }) => {
  // O roteiro `agente-trava`: o modelo nunca responde, a execucao so acaba quando o worker a aborta.
  const runId = await startRunThroughAssistant(page, owner.id, `agente-trava ${Date.now()}`);
  await waitForRun(runId, ["running"]);
  await page.getByRole("button", { name: "Parar" }).click();
  await expect(turn(page).getByText("Execução interrompida.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar" })).toBeVisible();
  expect((await waitForRun(runId)).status).toBe("cancelled");
});

test("a run followed live through SSE shows each update as the worker writes it, and a reload rebuilds it from the cursor with nothing lost or repeated", async ({ page, owner }) => {
  const prompt = `agente-ao-vivo ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);

  // A resposta do stream pelo caminho inteiro (proxy.ts, rewrite do Next, gateway de auth, API): SSE de verdade, sem compressao.
  const firstStream = page.waitForResponse((response) => /\/api\/agent-runs\/[^/]+\/stream/.test(response.url()) && response.url().includes(runId));
  await page.getByRole("link", { name: "Ver execução completa" }).click();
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
  await expect(conversation(page).getByText("Segunda e terça:")).toBeVisible();
  await expect(conversation(page).getByText("Quarta e quinta:")).toHaveCount(0);
  await page.getByRole("tab", { name: /Processo/ }).click();
  await expect(process(page).getByText("create_task")).toBeVisible();
  await expect(process(page).getByText("concluída")).toBeVisible();
  await page.getByRole("tab", { name: "Conversa" }).click();

  // Recarregar no meio (o segundo pedaco so chega 6 s depois): a conversa volta inteira pelas paginas e o stream reabre pelo cursor.
  const streamAfterReload = page.waitForRequest((request) => /\/api\/agent-runs\/[^/]+\/stream\?after=\d+/.test(request.url()));
  await page.reload();
  const reopened = await streamAfterReload;
  expect(Number(new URL(reopened.url()).searchParams.get("after"))).toBeGreaterThanOrEqual(4);
  await expect(conversation(page).getByText(prompt)).toHaveCount(1);
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await page.getByRole("tab", { name: /Processo/ }).click();
  await expect(process(page).getByText("create_task")).toHaveCount(1);
  await page.getByRole("tab", { name: "Conversa" }).click();
  await expect(page.getByText("Ao vivo")).toBeVisible();

  // O que chega depois do recarregamento continua de onde parou, sem repetir o que ja tinha.
  await expect(conversation(page).getByText("Quarta e quinta:")).toBeVisible();
  await expect(conversation(page).getByText("Segunda e terça:")).toHaveCount(1);
  await expect(conversation(page).getByText("Fim do plano.")).toBeVisible();
  await expect(heading(page).getByText("Concluída")).toBeVisible();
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
  await expect(heading(page).getByText("Concluída")).toBeVisible();
  expect(streams).toEqual([]);
});

test("cancelling a running run shows the request with the worst-case wait until the worker stops it, and a queued run stops at once", async ({ page, owner }) => {
  // O roteiro `agente-trava`: o modelo nunca responde, a execucao so acaba quando o worker a aborta.
  const runId = await startRunThroughAssistant(page, owner.id, `agente-trava ${Date.now()}`);
  await waitForRun(runId, ["running"]);
  await page.goto(webUrl(`/${owner.id}/execucoes/${runId}`));
  await expect(page.getByText("Ao vivo")).toBeVisible();

  await page.getByRole("button", { name: "Cancelar execução" }).click();

  // Outro processo roda a execucao: a API so grava o pedido, e a tela diz "pedido" com a espera maxima da API (a consulta do cancelamento do worker, 2 s no e2e).
  await expect(page.getByText(/Cancelamento pedido\. O agente para em até 2 s\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelamento pedido" })).toBeDisabled();

  // O worker enxerga o pedido na consulta do cancelamento, aborta a chamada ao modelo e fecha como cancelada: o stream traz o fim e a tela muda.
  await expect(heading(page).getByText("Cancelada")).toBeVisible();
  await expect(page.getByRole("button", { name: /Cancel/ })).toHaveCount(0);
  const stored = await readRun(runId);
  expect(stored.run?.status).toBe("cancelled");
  expect(stored.job?.cancelRequested).toBe(true);

  // Na fila nao ha processo a esperar: cancela na hora (a execucao esta retida: o worker nao a pega).
  const queuedId = await enqueueHeldRun(owner.id, `Nunca vai rodar ${Date.now()}`);
  await page.goto(webUrl(`/${owner.id}/execucoes/${queuedId}`));
  await page.getByRole("button", { name: "Cancelar execução" }).click();
  await expect(page.getByText("Execução cancelada.")).toBeVisible();
  await expect(heading(page).getByText("Cancelada")).toBeVisible();
  expect((await readRun(queuedId)).run?.status).toBe("cancelled");
});

test("the tasks and artifacts a run created are listed on the run screen and on its turn, with links that open them", async ({ page, owner }) => {
  // O roteiro `agente-cria-registros`: 5 s depois, o agente chama create_task e create_artifact pela capability de dominio do
  // worker, que grava no app.db ja ligado a execucao (`created_by_run_id`), com o nome do carimbo do prompt.
  const stamp = Date.now();
  const runId = await startRunThroughAssistant(page, owner.id, `agente-cria-registros ${stamp}`);
  const taskName = `Tarefa do agente ${stamp}`;
  const noteName = `Artefato do agente ${stamp}`;
  const otherTask = `Tarefa de outra origem ${stamp}`;
  await createTaskThroughApi(page, { name: otherTask, status: "todo" });

  // No turno do assistente: o que a execucao produziu, com link.
  const produced = page.getByRole("list", { name: "O que este turno produziu" });
  await expect(produced.getByRole("link", { name: new RegExp(taskName) })).toBeVisible();
  await expect(produced.getByRole("link", { name: new RegExp(noteName) })).toBeVisible();

  await page.goto(webUrl(`/${owner.id}/execucoes/${runId}`));
  const taskLink = page.getByRole("link", { name: new RegExp(taskName) });
  const noteLink = page.getByRole("link", { name: new RegExp(noteName) });
  await expect(page.getByRole("heading", { name: /Produziu/ })).toBeVisible();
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

test("agent runs stay off the task list and the agenda, and the Execuções link of the chat leads to their own screen", async ({ page, owner }) => {
  const prompt = `agente-rapido só aparece na tela de execuções ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);
  await waitForRun(runId);

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await expect(page.getByRole("navigation", { name: "Navegação inferior" })).toBeVisible();
  await expect(page.getByText(prompt)).toHaveCount(0);
  await page.goto(webUrl(`/${owner.id}`));
  await expect(page.getByRole("button", { name: "Buscar e criar" })).toBeVisible();
  await expect(page.getByText(prompt)).toHaveCount(0);

  // A dock nao tem a aba: o link fica no topo do chat, no lugar do antigo check.
  await expect(page.getByRole("navigation", { name: "Navegação inferior" }).getByRole("link", { name: "Execuções" })).toHaveCount(0);
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("dialog", { name: "Buscar e criar" }).getByRole("link", { name: "Execuções" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await expect(page.getByRole("link", { name: prompt })).toBeVisible();
});

test("another user cannot open a run that is not theirs", async ({ page, otherPage, owner, other }) => {
  const runId = await startRunThroughAssistant(page, owner.id, `agente-rapido segredo do dono ${Date.now()}`);
  await otherPage.goto(webUrl(`/${other.id}/execucoes/${runId}`));
  await expect(otherPage.getByText("Execução não encontrada.")).toBeVisible();
});

test("the threads list groups by the decision made on the thread and the decision survives a reload", async ({ page, owner }) => {
  const prompt = `agente-rapido revisar depois ${Date.now()}`;
  const runId = await startRunThroughAssistant(page, owner.id, prompt);
  await waitForRun(runId);

  // Toda thread nasce em Aguardando revisao; a execucao esta dentro dela, com o proprio status.
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  // As situacoes sao abas, e a lista entra em Aguardando revisao.
  await expect(page.getByRole("tab", { name: /^Aguardando revisão,/ })).toHaveAttribute("aria-selected", "true");
  const awaiting = page.getByRole("tabpanel");
  await expect(awaiting.getByRole("link", { name: prompt })).toBeVisible();
  await awaiting.getByRole("link", { name: prompt }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await expect(page.getByRole("list", { name: "Execuções da thread" }).getByRole("link", { name: prompt })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Situação: Aguardando revisão\./ })).toBeVisible();

  // Reservar pelo menu da situacao: a thread vai para Reservadas.
  await page.getByRole("button", { name: /^Situação: Aguardando revisão\./ }).click();
  await page.getByRole("option", { name: "Reservadas" }).click();
  await expect(page.getByRole("button", { name: /^Situação: Reservadas\./ })).toBeVisible();
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  await expect(page.getByRole("tabpanel").getByRole("link", { name: prompt })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Reservadas,/ }).click();
  await expect(page.getByRole("tabpanel").getByRole("link", { name: prompt })).toBeVisible();

  // Finalizar: sai de la e vai para a aba Finalizadas; a decisao ficou no servidor e sobrevive a recarregar.
  await page.getByRole("tabpanel").getByRole("link", { name: prompt }).click();
  await page.getByRole("button", { name: /^Situação: Reservadas\./ }).click();
  await page.getByRole("option", { name: "Finalizadas" }).click();
  await expect(page.getByRole("button", { name: /^Situação: Finalizadas\./ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /^Situação: Finalizadas\./ })).toBeVisible();
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("tab", { name: /^Reservadas,/ }).click();
  await expect(page.getByRole("tabpanel").getByRole("link", { name: prompt })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Finalizadas,/ }).click();
  await expect(page.getByRole("tabpanel").getByRole("link", { name: prompt })).toBeVisible();
});

test("a scheduled task is a thread: create it, see it in the thread detail with the Rotina mark, edit it from the menu and cancel it", async ({ page, owner }) => {
  const name = `Resumo agendado ${Date.now()}`;
  await page.goto(webUrl(`/${owner.id}/execucoes/agendadas/nova`));
  await page.getByRole("textbox", { name: "Título" }).fill(name);
  await page.getByRole("textbox", { name: "Instrução" }).fill("Diga uma frase curta para começar o dia.");
  await page.getByRole("button", { name: "Salvar" }).click();

  // O id da thread e o da tarefa agendada: criar leva ao detalhe da thread, com a marca fixa Rotina no lugar do seletor.
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Situação:/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancelar rotina" })).toBeVisible();

  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Editar rotina" }).click();
  await expect(page).toHaveURL(/\/execucoes\/agendadas\/[^/]+\/editar$/);
  await page.getByRole("textbox", { name: "Título" }).fill(`${name} editado`);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));

  // Cancelar rotina: a confirmacao, e a thread vai para Finalizadas (agora com o seletor).
  await page.getByRole("button", { name: "Cancelar rotina" }).click();
  await page.getByRole("alertdialog", { name: "Cancelar a rotina?" }).getByRole("button", { name: "Cancelar rotina" }).click();
  await expect(page.getByRole("button", { name: /^Situação: Finalizadas\./ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar rotina" })).toHaveCount(0);
});

test("the Execuções screen creates scheduled tasks from the header, and the old list of scheduled tasks redirects to it", async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  await expect(page.getByRole("link", { name: "Tarefas agendadas" })).toHaveCount(0);
  await page.getByRole("link", { name: "Nova tarefa agendada" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes/agendadas/nova`));

  await page.goto(webUrl(`/${owner.id}/execucoes/agendadas`));
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
});
