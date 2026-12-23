import { expect, type Page } from "@playwright/test";
import { chat, sendChatMessage } from "./chat";
import { connectModel } from "./connect-model";
import { AGENT_DEFAULT_ANSWER, ROUTER_OPTIONS, ROUTER_QUESTION } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * O Roteador na conversa (spec #509, #518), com a API e o worker de verdade: a pergunta com opções, a conversa reaberta, a
 * opção escolhida pelo teclado e o agente que respondeu.
 */
const { test } = signedInTest(__filename);

/** Carrega o app de novo e volta à conversa pela thread dela. */
async function reopen(page: Page, userId: string) {
  await page.goto(webUrl(`/${userId}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await chat(page).getByRole("link", { name: "Execuções" }).click();
  await page.getByRole("list", { name: /^Threads:/ }).first().getByRole("link").first().click();
  await page.getByRole("link", { name: "Abrir a conversa" }).click();
}

test("o Roteador pergunta, a conversa reaberta mantém a pergunta e a opção escolhida pelo teclado vai ao agente dela", async ({ page, owner }) => {
  await connectModel(page);
  const { agents } = (await (await page.request.get(webUrl("/api/ai/agents"))).json()) as { agents: { kind: string; name: string }[] };
  const agent = agents.find((item) => item.kind === "receiver");
  if (!agent) throw new Error("a pessoa nova nasce sem agente que receba pedidos");
  const [withAgent, withConversation] = ROUTER_OPTIONS.map((option) => option.texto) as [string, string];

  await sendChatMessage(page, owner.id, `viagem rota-pergunta ${Date.now()}`);
  const log = page.getByRole("log");
  const group = log.getByRole("group", { name: "Escolha uma resposta" });
  const first = group.getByRole("button", { name: `${withAgent} ${agent.name}` });
  const second = group.getByRole("button", { name: `${withConversation} Conversa` });
  await expect(first).toBeVisible({ timeout: 20_000 });
  await expect(log.getByText(ROUTER_QUESTION)).toBeVisible();
  await expect(log.getByText("Roteador", { exact: true })).toBeVisible();
  await expect(log.getByText("aguardando resposta")).toBeVisible();
  await expect(chat(page).getByRole("textbox", { name: "Mensagem para a IA" })).toHaveAttribute("placeholder", "Ou escreva do seu jeito");

  await reopen(page, owner.id);
  await expect(first).toBeEnabled({ timeout: 20_000 });
  await first.focus();
  await page.keyboard.press("Enter");

  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(first).toBeFocused();
  await expect(second).toHaveAttribute("aria-disabled", "true");
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 20_000 });
  const answer = log.getByRole("listitem").filter({ hasText: AGENT_DEFAULT_ANSWER });
  await expect(answer.getByText(agent.name, { exact: true })).toBeVisible();
  await expect(answer.getByText(/· médio · openrouter$/)).toBeVisible();
  await expect(log.getByText("aguardando resposta")).toHaveCount(0);

  await reopen(page, owner.id);
  await expect(first).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await expect(answer.getByText(agent.name, { exact: true })).toBeVisible();
});
