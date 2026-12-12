import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { seedChatConversation } from "./agent-runs-seam";
import { AGENT_DEFAULT_ANSWER, CHAT_TITLE_ANSWER } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * O resumo da conversa (`/[userId]/conversas/[conversationId]`, S22c): a tela le so `GET /api/requests/:id`, entao abre a
 * conversa do armazenamento antigo e a do `agents.db` do mesmo jeito. Desde o corte da S22b (#352) a criacao do chat e so a
 * do `agents.db`: o primeiro caso cria a conversa pela tela (o worker a roda e da o titulo), e os demais plantam a conversa no
 * `agents.db` pelas portas do worker (`seedChatConversation`) para controlar o titulo, o turno aberto e a situacao.
 */
const { test } = signedInTest(__filename);

test("the conversation of a chat created from the screen opens on the conversation page through its thread", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Planeje minha semana de leitura");
  await expect(page.getByRole("log").getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();

  // O link do topo do chat (no lugar do antigo check) leva a Execuções; a thread da conversa abre a conversa.
  await chat(page).getByRole("link", { name: "Execuções" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("list", { name: /^Threads:/ }).first().getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await page.getByRole("link", { name: "Abrir a conversa" }).click();

  await expect(page).toHaveURL(new RegExp(`/${owner.id}/conversas/[^/]+$`));
  await expect(page.getByRole("heading", { level: 1, name: CHAT_TITLE_ANSWER })).toBeVisible();
  await expect(page.getByRole("region", { name: "Conversa", exact: true }).getByText("1 turno")).toBeVisible();
});

test("a conversation that only exists in agents.db opens on its page, shows its turn and changes its situation without touching tasks", async ({ page, owner }) => {
  const title = `Conversa do agents.db ${Date.now()}`;
  const conversationId = await seedChatConversation(owner.id, { title, text: "Qual e o plano da semana?", answer: "Foco em leitura.", finished: true });
  // A casca do app le listas de tarefas (agenda, acompanhadas); o que a conversa nao pode e pedir a tarefa dela pelo id.
  const taskReads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith(`/api/tasks/${conversationId}`)) taskReads.push(request.url());
  });

  await page.goto(webUrl(`/${owner.id}/conversas/${conversationId}`));

  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const conversation = page.getByRole("region", { name: "Conversa", exact: true });
  await expect(conversation.getByText("1 turno")).toBeVisible();
  await expect(conversation.getByText("Qual e o plano da semana?")).toBeVisible();
  // A opcao "pular revisao" nasce ligada: o turno concluido fecha a conversa revisada.
  await page.getByRole("button", { name: "Revisada. Mudar situação" }).click();
  await page.getByRole("option", { name: /Guardada/ }).click();
  await expect(page.getByRole("button", { name: "Guardada. Mudar situação" })).toBeVisible();

  // A escolha ficou no servidor: reabrir a pagina a mostra.
  await page.reload();
  await expect(page.getByRole("button", { name: "Guardada. Mudar situação" })).toBeVisible();

  // "Continuar de onde parou" abre o chat com a conversa carregada.
  await page.getByRole("button", { name: "Continuar a conversa de onde parou" }).click();
  const log = page.getByRole("log");
  await expect(log.getByText("Qual e o plano da semana?")).toBeVisible();
  await expect(log.getByText("Foco em leitura.")).toBeVisible();
  expect(taskReads).toEqual([]);
});

test("an open conversation that only exists in agents.db shows in the execution drawer and opens its conversation page", async ({ page, owner }) => {
  const title = `Conversa aberta na gaveta ${Date.now()}`;
  // O turno fica na fila (o job nasce segurado): a conversa esta em andamento e nao e tarefa.
  const conversationId = await seedChatConversation(owner.id, { title, text: "Resuma meus emails", finished: false });

  await page.goto(webUrl(`/${owner.id}/tarefas`));

  const drawer = page.getByRole("region", { name: "Em andamento" });
  // A gaveta abre em uma linha; tocar nela mostra as linhas com o link.
  await drawer.getByRole("button", { name: new RegExp(title) }).click();
  const row = drawer.getByRole("link", { name: new RegExp(title) });
  await expect(row).toHaveAttribute("href", `/${owner.id}/conversas/${conversationId}`);
  await row.click();

  await expect(page).toHaveURL(new RegExp(`/${owner.id}/conversas/${conversationId}$`));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
});

test("the old task address of a conversation id still opens the conversation", async ({ page, owner }) => {
  const title = `Conversa pelo endereco antigo ${Date.now()}`;
  const conversationId = await seedChatConversation(owner.id, { title, text: "Oi", finished: true });

  await page.goto(webUrl(`/${owner.id}/tarefas/${conversationId}`));

  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("region", { name: "Conversa", exact: true })).toBeVisible();
});
