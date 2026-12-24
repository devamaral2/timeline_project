import { expect } from "@playwright/test";
import { chat } from "./chat";
import { connectModel } from "./connect-model";
import { AGENT_DEFAULT_ANSWER, AGENT_PROVIDER } from "./model-mocks.mjs";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

const { test } = signedInTest(__filename);

interface FailedRun {
  id: string;
  status: string;
  error: string | null;
}

test("apagar a chave mostra o erro próprio com atalho no chat e numa execução aberta na tela Execuções", async ({ page, owner }) => {
  await connectModel(page);
  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  const textbox = chat(page).getByRole("textbox", { name: "Mensagem para a IA" });
  const log = chat(page).getByRole("log");

  await textbox.fill("primeira mensagem com a chave");
  await chat(page).getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(log.getByText(AGENT_DEFAULT_ANSWER)).toBeVisible({ timeout: 20_000 });

  const deleted = await page.request.delete(webUrl(`/api/ai/vault/${AGENT_PROVIDER}`), { headers: fromApp() });
  expect(deleted.status()).toBe(204);
  // Com saldo do uso grátis (spec #436) a pessoa sem chave ainda tem opções; o padrão dela é que deixou de existir.
  await expect
    .poll(async () => ((await (await page.request.get(webUrl("/api/requests/model/options"))).json()) as { unavailableDefault?: unknown }).unavailableDefault !== undefined, {
      timeout: 15_000,
    })
    .toBe(true);

  await textbox.fill("segunda mensagem sem a chave");
  await chat(page).getByRole("button", { name: "Enviar mensagem" }).click();
  const failureText = /Falta a chave do provedor OpenRouter/;
  await expect(log.getByText(failureText)).toBeVisible({ timeout: 30_000 });
  await expect(log.getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", `/${owner.id}/modelos-e-agentes`);
  await expect(log.getByText(/model_key_missing/)).toHaveCount(0);

  // A execução que falhou, aberta na tela Execuções, tem o mesmo texto próprio e o mesmo atalho.
  const runs = (await (await page.request.get(webUrl("/api/agent-runs?limit=50"))).json()) as FailedRun[];
  const failed = runs.find((run) => run.status === "failed" && run.error?.startsWith("model_key_missing"));
  expect(failed, "execução que falhou por falta de chave").toBeTruthy();
  if (!failed) return;
  await page.goto(webUrl(`/${owner.id}/execucoes/${failed.id}`));
  const alert = page.getByRole("alert").filter({ hasText: failureText });
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText("model_key_missing");
  const shortcut = page.getByRole("link", { name: "Abrir Configurações" });
  await expect(shortcut).toHaveAttribute("href", `/${owner.id}/modelos-e-agentes`);
  await shortcut.click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/modelos-e-agentes`));
});
