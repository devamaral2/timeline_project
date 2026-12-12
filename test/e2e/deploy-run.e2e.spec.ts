import { expect } from "@playwright/test";
import { plantDeployRun } from "./agent-runs-seam";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * O deploy que o pipeline relata e uma execucao de agente do tipo `deploy` (S23): ele aparece no historico de execucoes e o
 * detalhe dela (`/execucoes/<id>`) mostra o instantaneo (andamento, informacoes, sessoes, falha) e o log de cada etapa, lidos
 * por `GET /api/agent-runs/:id/deploy` e `/deploy/steps/:stepId/log`. A execucao e plantada no `agents.db` pela costura.
 */
const { test } = signedInTest(__filename);

test("a failed deploy run is listed in the history and its detail shows the snapshot and the step log", async ({ page, owner }) => {
  const reportId = `dep-${Date.now()}`;
  const runId = await plantDeployRun(owner.id, {
    reportId,
    status: "failed",
    conclusion: "Os testes falharam: nada foi publicado.",
    steps: [
      { id: "unit", state: "failed", note: "3 testes falharam", log: "FAIL src/agenda.test.ts\n  esperava 3, veio 2\n" },
      { id: "build", state: "stopped" },
    ],
  });

  // O historico traz o deploy entre as execucoes, com o tipo.
  await page.goto(webUrl(`/${owner.id}/execucoes`));
  const row = page.getByRole("link", { name: new RegExp(`Deploy braid ${reportId}`) });
  await expect(row).toBeVisible();
  // O deploy e uma execucao avulsa: ela abre a propria thread (de mesmo id), e a execucao esta dentro dela.
  await expect(row).toHaveAttribute("href", `/${owner.id}/execucoes/threads/${runId}`);
  await row.click();
  await page.getByRole("list", { name: "Execuções da thread" }).getByRole("link").first().click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}/execucoes/${runId}`));

  // O instantaneo: a sessao que falhou vem aberta, a etapa que falhou vem escolhida e a conclusao do pipeline aparece.
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Deploy braid ${reportId}`);
  await expect(page.getByRole("region", { name: "Andamento do deploy" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Informações" })).toContainText("09a2a336f");
  await expect(page.getByRole("button", { name: /Unit e build/ })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("list", { name: "Etapas de Unit e build" }).getByRole("button", { name: /unit/ })).toContainText("3 testes falharam");
  await expect(page.getByRole("region", { name: "Falha" })).toContainText("Os testes falharam: nada foi publicado.");

  // O log da etapa que falhou vem da rota de log da execucao.
  const log = page.getByRole("region", { name: "Log de unit" });
  await expect(log).toContainText("FAIL src/agenda.test.ts");
  await expect(log).toContainText("esperava 3, veio 2");

  // Outra etapa, outro log: a que nao tem texto diz que nao ha log.
  await page.getByRole("list", { name: "Etapas de Unit e build" }).getByRole("button", { name: /build/ }).click();
  await expect(page.getByRole("region", { name: "Log de build" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Log de unit" })).toHaveCount(0);
});

test("a deploy run of another user is not found", async ({ page, owner, other }) => {
  const runId = await plantDeployRun(other.id, { reportId: `dep-x-${Date.now()}`, status: "completed", conclusion: "Deploy concluído.", steps: [{ id: "unit", state: "passed" }] });
  await page.goto(webUrl(`/${owner.id}/execucoes/${runId}`));
  await expect(page.getByText("Execução não encontrada.")).toBeVisible();
});
