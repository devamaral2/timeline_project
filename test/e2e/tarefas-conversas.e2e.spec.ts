import { expect } from "@playwright/test";
import { seedChatConversation } from "./agent-runs-seam";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * As conversas na lista de Tarefas (`/[userId]/tarefas`, S22e): a conversa que só existe no `agents.db` (planta-se pelas
 * portas do worker, `seedChatConversation`, porque a API do e2e sobe com a criação antiga) aparece na gaveta da situação
 * dela, abre em `/conversas/<id>` e muda de situação pela própria linha, por `PUT /api/requests/:id/skip-review`.
 */
const { test } = signedInTest(__filename);

test("a conversation that only exists in agents.db shows in the right drawer of the task list and opens its conversation page", async ({ page, owner }) => {
  const title = `Conversa na lista ${Date.now()}`;
  const conversationId = await seedChatConversation(owner.id, { title, text: "Qual e o plano da semana?", answer: "Foco em leitura.", finished: true });
  const taskReads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith(`/api/tasks/${conversationId}`)) taskReads.push(request.url());
  });

  await page.goto(webUrl(`/${owner.id}/tarefas`));

  // A opcao "pular revisao" nasce ligada: o turno concluido fecha a conversa revisada, em Finalizadas (fechada).
  const ended = page.getByRole("region", { name: /Finalizadas/ });
  await ended.getByRole("button", { name: /Finalizadas/ }).click();
  const row = ended.getByRole("link", { name: new RegExp(title) });
  await expect(row).toHaveAttribute("href", `/${owner.id}/conversas/${conversationId}`);
  await row.click();

  await expect(page).toHaveURL(new RegExp(`/${owner.id}/conversas/${conversationId}$`));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  expect(taskReads).toEqual([]);
});

test("changing the situation of a conversation row moves it to the other drawer and the choice survives a reload", async ({ page, owner }) => {
  const title = `Conversa que muda de gaveta ${Date.now()}`;
  const conversationId = await seedChatConversation(owner.id, { title, text: "Resuma o dia", answer: "Dia tranquilo.", finished: true });
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT") puts.push(new URL(request.url()).pathname);
  });

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  await page.getByRole("region", { name: /Finalizadas/ }).getByRole("button", { name: /Finalizadas/ }).click();
  await page.getByRole("button", { name: new RegExp(`Revisada. Mudar situação de “${title}”`) }).click();
  await page.getByRole("option", { name: "Para revisar" }).click();

  const now = page.getByRole("region", { name: /Para agora/ });
  await expect(now.getByRole("link", { name: new RegExp(title) })).toHaveAttribute("href", `/${owner.id}/conversas/${conversationId}`);
  await expect.poll(() => puts).toContain(`/api/requests/${conversationId}/skip-review`);
  expect(puts.some((path) => path.startsWith("/api/tasks/"))).toBe(false);

  await page.reload();
  await expect(page.getByRole("region", { name: /Para agora/ }).getByRole("link", { name: new RegExp(title) })).toBeVisible();
});
