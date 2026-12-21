import { expect } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { seedChatConversation } from "./agent-runs-seam";
import { AGENT_DEFAULT_ANSWER } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * A conversa nao tem pagina de resumo: o caminho ate ela e a thread (`/[userId]/execucoes/threads/<id>`), e "Abrir a conversa"
 * reabre o chat com ela carregada, tambem a partir da gaveta "Em andamento". Desde o corte da S22b (#352) a criacao do chat e so
 * a do `agents.db`: o primeiro caso cria a conversa pela tela (o worker a roda e da o titulo), e os demais plantam a conversa
 * no `agents.db` pelas portas do worker (`seedChatConversation`) para controlar o titulo, o turno aberto e a situacao.
 */
const { test } = signedInTest(__filename, { model: true });

test("the conversation of a chat created from the screen reopens in the chat through its thread", async ({ page, owner }) => {
  await sendChatMessage(page, owner.id, "Planeje minha semana de leitura");
  await expect(page.getByRole("log").getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();

  // O link do topo do chat (no lugar do antigo check) leva a Execucoes; a thread da conversa a reabre no chat.
  await chat(page).getByRole("link", { name: "Execuções" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes`));
  await page.getByRole("list", { name: /^Threads:/ }).first().getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/${owner.id}/execucoes/threads/[^/]+$`));
  await page.getByRole("link", { name: "Abrir a conversa" }).click();

  const log = page.getByRole("log");
  await expect(log.getByText("Planeje minha semana de leitura")).toBeVisible();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible();
});

test("a conversation that only exists in agents.db opens in the chat from its thread without touching tasks", async ({ page, owner }) => {
  const title = `Conversa do agents.db ${Date.now()}`;
  const conversationId = await seedChatConversation(owner.id, { title, text: "Qual e o plano da semana?", answer: "Foco em leitura.", finished: true });
  // A casca do app le listas de tarefas (agenda, acompanhadas); o que a conversa nao pode e pedir a tarefa dela pelo id.
  const taskReads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith(`/api/tasks/${conversationId}`)) taskReads.push(request.url());
  });

  // A thread tem o id da conversa.
  await page.goto(webUrl(`/${owner.id}/execucoes/threads/${conversationId}`));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await page.getByRole("link", { name: "Abrir a conversa" }).click();

  const log = page.getByRole("log");
  await expect(log.getByText("Qual e o plano da semana?")).toBeVisible();
  await expect(log.getByText("Foco em leitura.")).toBeVisible();
  expect(taskReads).toEqual([]);
});

test("an open conversation that only exists in agents.db shows in the execution drawer and opens in the chat", async ({ page, owner }) => {
  const title = `Conversa aberta na gaveta ${Date.now()}`;
  // O turno fica na fila (o job nasce segurado): a conversa esta em andamento e nao e tarefa.
  await seedChatConversation(owner.id, { title, text: "Resuma meus emails", finished: false });

  await page.goto(webUrl(`/${owner.id}/tarefas`));

  const drawer = page.getByRole("region", { name: "Em andamento" });
  // A gaveta abre em uma linha; tocar nela mostra as linhas, e tocar numa linha abre a conversa no chat.
  await drawer.getByRole("button", { name: new RegExp(title) }).click();
  await drawer.getByRole("button", { name: new RegExp(title) }).click();

  await expect(page.getByRole("log").getByText("Resuma meus emails")).toBeVisible();
});
