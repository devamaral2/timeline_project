import { afterEach, describe, expect, it } from "vitest";
import { type ComposioToolkitGuideContentRecord, ToolkitGuideRefreshLimitError } from "./composio-toolkit-guides-repository";
import { openTempAgentsStore, type TempAgentsStore } from "./store-testing";

let temp: TempAgentsStore | undefined;
afterEach(() => {
  temp?.cleanup();
  temp = undefined;
});

const sampleGuide: ComposioToolkitGuideContentRecord = {
  overview: "Permite buscar, ler e rascunhar e-mails pela conta conectada.",
  capabilities: [
    { group: "Leitura", access: "read", accessNote: "somente leitura", items: ["Buscar mensagens", "Listar marcadores"] },
    { group: "Envio", access: "send", accessNote: "envio real", items: ["Enviar e-mail"] },
  ],
  examples: [
    { command: "/email", prompt: "Resuma meus e-mails não lidos de hoje." },
  ],
  caveats: ["O envio de e-mail envia imediatamente para o destinatário."],
  officialMcpDocUrl: "https://docs.composio.dev/docs/mcp",
};

describe("SqliteComposioToolkitGuideRepository", () => {
  it("armazena geracao inicial, cache pronto, falha e protege contra corrida de run antigo", async () => {
    let now = new Date("2026-12-16T12:00:00.000Z");
    temp = openTempAgentsStore({ now: () => now });
    const guides = temp.store.toolkitGuides;

    expect(await guides.get("gmail")).toBeUndefined();

    const first = await guides.beginFirstVisitGeneration("Gmail", "run-1");
    expect(first).toMatchObject({
      toolkitSlug: "gmail",
      status: "generating",
      guide: null,
      toolCount: null,
      runId: "run-1",
      error: null,
      generatedAt: null,
    });

    // Segunda visita simultanea nao sobrescreve o runId original.
    const concurrent = await guides.beginFirstVisitGeneration("gmail", "run-2");
    expect(concurrent.runId).toBe("run-1");

    now = new Date("2026-12-16T12:00:10.000Z");
    expect(
      await guides.markReady("gmail", {
        guide: sampleGuide,
        toolCount: 14,
        generatedAt: "2026-12-16T12:00:10.000Z",
        runId: "run-1",
      }),
    ).toBe(true);

    const ready = await guides.get("gmail");
    expect(ready).toMatchObject({
      toolkitSlug: "gmail",
      status: "ready",
      guide: sampleGuide,
      toolCount: 14,
      runId: "run-1",
      error: null,
      generatedAt: "2026-12-16T12:00:10.000Z",
    });

    // Refresh inicia uma nova geracao com novo runId; um run antigo nao pode sobrescreve-lo. O guia anterior fica na linha
    // (a tela o mostra ate o novo ficar pronto).
    now = new Date("2026-12-16T12:01:00.000Z");
    const refreshed = await guides.beginGeneration("gmail", "run-3");
    expect(refreshed).toMatchObject({
      toolkitSlug: "gmail",
      status: "generating",
      guide: sampleGuide,
      toolCount: 14,
      generatedAt: "2026-12-16T12:00:10.000Z",
      runId: "run-3",
    });

    expect(
      await guides.markFailed("gmail", { error: "Erro atrasado", runId: "run-1" }),
    ).toBe(false);
    expect((await guides.get("gmail"))?.status).toBe("generating");

    expect(
      await guides.markFailed("gmail", { error: "Falha ao consultar Composio", runId: "run-3" }),
    ).toBe(true);
    // A falha e so da tentativa nova: o guia anterior continua, sem voltar a `ready`.
    expect(await guides.get("gmail")).toMatchObject({
      toolkitSlug: "gmail",
      status: "failed",
      guide: sampleGuide,
      toolCount: 14,
      generatedAt: "2026-12-16T12:00:10.000Z",
      runId: "run-3",
      error: "Falha ao consultar Composio",
    });
  });

  it("sem guia anterior, a falha fica sem guia", async () => {
    temp = openTempAgentsStore();
    const guides = temp.store.toolkitGuides;
    await guides.beginFirstVisitGeneration("notion", "run-1");
    expect(await guides.markFailed("notion", { error: "Sem modelo", runId: "run-1" })).toBe(true);
    expect(await guides.get("notion")).toMatchObject({ status: "failed", guide: null, toolCount: null, generatedAt: null });
  });

  it("enqueueToolkitGuide persiste run, job e composio_toolkit_guides.run_id atomicamente e markFailedIfGenerating protege contra sobrescrita", async () => {
    temp = openTempAgentsStore();
    const { store } = temp;

    const first = await store.enqueueToolkitGuide({
      userId: "u1",
      toolkitSlug: "Gmail",
      mode: "first-visit",
    });
    expect(first.created).toBe(true);
    expect(first.run).toBeDefined();
    expect(first.guide).toMatchObject({
      toolkitSlug: "gmail",
      status: "generating",
      runId: first.run?.id,
    });

    // Um segundo pedido first-visit (mesmo de outro usuario) reaproveita a linha sem criar novo run.
    const second = await store.enqueueToolkitGuide({
      userId: "u2",
      toolkitSlug: "gmail",
      mode: "first-visit",
    });
    expect(second.created).toBe(false);
    expect(second.run).toBeUndefined();
    expect(second.guide.runId).toBe(first.run?.id);

    // Refresh enquanto o run ainda esta queued/running nao cria novo run.
    const refreshWhileActive = await store.enqueueToolkitGuide({
      userId: "u1",
      toolkitSlug: "gmail",
      mode: "refresh",
    });
    expect(refreshWhileActive.created).toBe(false);
    expect(refreshWhileActive.guide.runId).toBe(first.run?.id);

    // Job reivindicado ja enxerga o mesmo runId na tabela de guias.
    const [job1] = await store.jobs.claim(["toolkit-guide"], 1);
    expect(job1?.runId).toBe(first.run?.id);
    await store.jobs.complete(
      { jobId: job1.id, fencingToken: job1.fencingToken },
      { status: "succeeded", result: { outcome: "completed" } },
    );
    await store.toolkitGuides.markReady("gmail", {
      guide: sampleGuide,
      toolCount: 4,
      generatedAt: "2026-12-16T12:00:00.000Z",
      runId: first.run?.id,
    });

    // markFailedIfGenerating nao sobrescreve um guia que ja ficou ready.
    expect(
      await store.toolkitGuides.markFailedIfGenerating("gmail", {
        error: "Nao deveria sobrescrever",
        runId: first.run?.id,
      }),
    ).toBe(false);
    expect((await store.toolkitGuides.get("gmail"))?.status).toBe("ready");

    // Refresh apos ready cria novo run e ja grava o novo run_id antes do claim.
    const refreshed = await store.enqueueToolkitGuide({
      userId: "u1",
      toolkitSlug: "gmail",
      mode: "refresh",
    });
    expect(refreshed.created).toBe(true);
    expect(refreshed.run?.id).not.toBe(first.run?.id);
    expect(refreshed.guide).toMatchObject({
      status: "generating",
      runId: refreshed.run?.id,
    });

    const [job2] = await store.jobs.claim(["toolkit-guide"], 1);
    expect(job2?.runId).toBe(refreshed.run?.id);
    expect((await store.toolkitGuides.get("gmail"))?.runId).toBe(job2?.runId);

    // Reconciliacao condicional marca failed apenas se ainda estiver generating com aquele runId.
    expect(
      await store.toolkitGuides.markFailedIfGenerating("gmail", {
        error: "Run antigo ignorado",
        runId: first.run?.id,
      }),
    ).toBe(false);
    expect(
      await store.toolkitGuides.markFailedIfGenerating("gmail", {
        error: "Execucao sumiu",
        runId: refreshed.run?.id,
      }),
    ).toBe(true);
    expect(await store.toolkitGuides.get("gmail")).toMatchObject({
      status: "failed",
      runId: refreshed.run?.id,
      error: "Execucao sumiu",
      guide: sampleGuide,
      toolCount: 4,
    });
  });

  it("limita a 3 atualizacoes por servico numa janela movel de 7 dias", async () => {
    let now = new Date("2026-12-16T12:00:00.000Z");
    temp = openTempAgentsStore({ now: () => now });
    const { store } = temp;

    // Termina cada atualizacao antes da proxima: com uma ativa, o pedido reaproveita a execucao e nao conta.
    async function refreshAndFinish(slug: string) {
      const enqueued = await store.enqueueToolkitGuide({ userId: "u1", toolkitSlug: slug, mode: "refresh" });
      expect(enqueued.created).toBe(true);
      const [job] = await store.jobs.claim(["toolkit-guide"], 1);
      await store.jobs.complete(
        { jobId: job.id, fencingToken: job.fencingToken },
        { status: "succeeded", result: { outcome: "completed" } },
      );
      return enqueued;
    }

    // A primeira visita nao conta para o limite.
    const first = await store.enqueueToolkitGuide({ userId: "u1", toolkitSlug: "google_drive", mode: "first-visit" });
    const [firstJob] = await store.jobs.claim(["toolkit-guide"], 1);
    await store.jobs.complete(
      { jobId: firstJob.id, fencingToken: firstJob.fencingToken },
      { status: "succeeded", result: { outcome: "completed" } },
    );
    expect(first.created).toBe(true);

    await refreshAndFinish("google_drive");
    expect(await store.toolkitGuides.refreshAvailableAt("google_drive")).toBeNull();
    now = new Date("2026-12-17T12:00:00.000Z");
    await refreshAndFinish("google_drive");
    now = new Date("2026-12-18T12:00:00.000Z");
    await refreshAndFinish("google_drive");

    // Outro servico cujo slug casaria com o `_` como curinga do LIKE nao entra na conta.
    expect(await store.toolkitGuides.refreshAvailableAt("googlexdrive")).toBeNull();
    await refreshAndFinish("googlexdrive");

    // A quarta na mesma semana e recusada, com a data em que a mais antiga sai da janela.
    const expected = new Date("2026-12-23T12:00:00.000Z");
    expect(await store.toolkitGuides.refreshAvailableAt("google_drive")).toEqual(expected);
    now = new Date("2026-12-19T12:00:00.000Z");
    const runBefore = (await store.toolkitGuides.get("google_drive"))?.runId;
    const refused = store.enqueueToolkitGuide({ userId: "u2", toolkitSlug: "google_drive", mode: "refresh" });
    await expect(refused).rejects.toBeInstanceOf(ToolkitGuideRefreshLimitError);
    await expect(refused).rejects.toMatchObject({ availableAt: expected });
    // A recusa nao abre execucao nem troca o run da linha.
    expect((await store.toolkitGuides.get("google_drive"))?.runId).toBe(runBefore);

    // Passada a semana da mais antiga, cabe de novo.
    now = new Date("2026-12-23T12:00:01.000Z");
    expect(await store.toolkitGuides.refreshAvailableAt("google_drive")).toBeNull();
    await refreshAndFinish("google_drive");
  });

  it("a tentativa que perdeu o lease nao publica nem marca falha; a que o tem, publica", async () => {
    let now = new Date("2026-12-16T12:00:00.000Z");
    temp = openTempAgentsStore({ now: () => now });
    const { store } = temp;

    const enqueued = await store.enqueueToolkitGuide({ userId: "u1", toolkitSlug: "gmail", mode: "first-visit" });
    const runId = enqueued.run?.id;
    const [first] = await store.jobs.claim(["toolkit-guide"], 1, { leaseMs: 1_000 });
    const oldFence = { jobId: first.id, fencingToken: first.fencingToken };

    // O lease vence e a recuperacao entrega o mesmo job (e o mesmo run) a outra tentativa, com outro fencing token.
    now = new Date("2026-12-16T12:00:05.000Z");
    await store.jobs.recover();
    const [second] = await store.jobs.claim(["toolkit-guide"], 1, { leaseMs: 60_000 });
    expect(second?.id).toBe(first.id);
    expect(second?.fencingToken).not.toBe(first.fencingToken);
    const newFence = { jobId: second.id, fencingToken: second.fencingToken };

    const ready = { guide: sampleGuide, toolCount: 4, generatedAt: "2026-12-16T12:00:05.000Z", runId };
    expect(await store.toolkitGuides.markReady("gmail", { ...ready, fence: oldFence })).toBe(false);
    expect(await store.toolkitGuides.markFailed("gmail", { error: "velha", runId, fence: oldFence })).toBe(false);
    expect((await store.toolkitGuides.get("gmail"))?.status).toBe("generating");

    expect(await store.toolkitGuides.markReady("gmail", { ...ready, fence: newFence })).toBe(true);
    expect((await store.toolkitGuides.get("gmail"))?.status).toBe("ready");
  });

  it("com cancelamento pedido o guia nao e publicado, mesmo com o lease valendo", async () => {
    temp = openTempAgentsStore();
    const { store } = temp;
    const enqueued = await store.enqueueToolkitGuide({ userId: "u1", toolkitSlug: "gmail", mode: "first-visit" });
    const runId = enqueued.run?.id ?? "";
    const [job] = await store.jobs.claim(["toolkit-guide"], 1, { leaseMs: 60_000 });
    const fence = { jobId: job.id, fencingToken: job.fencingToken };

    await store.jobs.requestCancel(runId, "u1");
    const ready = { guide: sampleGuide, toolCount: 4, generatedAt: "2026-12-16T12:00:05.000Z", runId, fence };
    expect(await store.toolkitGuides.markReady("gmail", ready)).toBe(false);
    expect((await store.toolkitGuides.get("gmail"))?.status).toBe("generating");
  });
});
