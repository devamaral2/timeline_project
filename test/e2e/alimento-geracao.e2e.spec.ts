import { expect } from "@playwright/test";
import { waitForRun, withAgentsStore } from "./agent-runs-seam";
import { readArtifactThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

/**
 * A geracao dos nutrientes de um alimento depois do corte da S22b (#352): o alimento criado pela API nasce `pending`, a API
 * abre uma execucao `food-generation` no `agents.db`, o worker de verdade (processo a parte) a pega, chama o modelo simulado
 * por HTTP (roteiro `alimento-http-arroz` de `model-mocks.mjs`) e o pedido termina `completed` com os totais gravados no alimento.
 */
const { test } = signedInTest(__filename, { model: true });

test("a food created through the API is filled by the worker and its request ends completed", async ({ page, owner }) => {
  const created = await page.request.post(webUrl("/api/artifacts"), {
    data: { type: "food", data: { inputText: `alimento-http-arroz ${Date.now()}` } },
    headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
  });
  expect(created.status()).toBe(201);
  const artifactId = ((await created.json()) as { artifactId: string }).artifactId;

  await expect
    .poll(async () => {
      const artifact = (await readArtifactThroughApi(page, artifactId)) as unknown as { data?: { generation?: { status?: string } } };
      return artifact.data?.generation?.status;
    }, { timeout: 30_000 })
    .toBe("completed");

  const food = (await readArtifactThroughApi(page, artifactId)) as unknown as { data: { totals: { totalCaloriesKcal: number } } };
  expect(food.data.totals.totalCaloriesKcal).toBe(130);

  // A execucao que o gerou e a do agents.db, e o pedido dela (`GET /api/requests/:id`) esta `completed`.
  const [run] = await withAgentsStore((store) => store.runs.list(owner.id, { kind: "food-generation" }));
  expect(run).toMatchObject({ kind: "food-generation", payload: { artifactId } });
  await waitForRun(run.id, ["succeeded"]);
  const request = await page.request.get(webUrl(`/api/requests/${run.id}`));
  expect(((await request.json()) as { route: string; status: string })).toMatchObject({ route: "food", status: "completed" });
});
