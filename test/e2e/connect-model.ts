import { expect, type Page } from "@playwright/test";
import { AGENT_MODEL, AGENT_PROVIDER } from "./model-mocks.mjs";
import { fromApp, webUrl } from "./web-url";

/**
 * O chat só responde para quem ligou um provedor (#479): grava uma chave de mentira no vault da pessoa logada, que o
 * worker confere nos serviços simulados de `vault-mocks.mjs`, e escolhe o modelo simulado como padrão dela.
 */
export async function connectModel(page: Page): Promise<void> {
  const saved = await page.request.put(webUrl(`/api/ai/vault/${AGENT_PROVIDER}`), { headers: fromApp(), data: { value: "e2e-mocked-person-key" } });
  expect(saved.ok(), `gravar a chave falsa: ${saved.status()}`).toBeTruthy();
  // Enquanto o worker não confere a chave, o padrão é recusado.
  await expect(async () => {
    const response = await page.request.put(webUrl("/api/ai/default-model"), {
      headers: fromApp(),
      data: { provider: AGENT_PROVIDER, model: AGENT_MODEL, effort: "medium" },
    });
    expect(response.status(), await response.text()).toBe(200);
  }).toPass({ timeout: 30_000 });
}
