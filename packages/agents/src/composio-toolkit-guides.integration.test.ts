import { afterEach, describe, expect, it } from "vitest";
import type { ComposioToolkitGuideContentRecord } from "./composio-toolkit-guides-repository";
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

    // Refresh inicia uma nova geracao com novo runId; um run antigo nao pode sobrescreve-lo.
    now = new Date("2026-12-16T12:01:00.000Z");
    const refreshed = await guides.beginGeneration("gmail", "run-3");
    expect(refreshed).toMatchObject({
      toolkitSlug: "gmail",
      status: "generating",
      guide: null,
      runId: "run-3",
    });

    expect(
      await guides.markFailed("gmail", { error: "Erro atrasado", runId: "run-1" }),
    ).toBe(false);
    expect((await guides.get("gmail"))?.status).toBe("generating");

    expect(
      await guides.markFailed("gmail", { error: "Falha ao consultar Composio", runId: "run-3" }),
    ).toBe(true);
    expect(await guides.get("gmail")).toMatchObject({
      toolkitSlug: "gmail",
      status: "failed",
      guide: null,
      runId: "run-3",
      error: "Falha ao consultar Composio",
    });
  });
});
