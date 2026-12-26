import {
  promptInjectionMessage, promptInjectionText, ROUTER_SENSITIVE_DATA_TEXT, sensitiveDataSavedText,
} from "@repo/contracts";
import { sensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { describe, expect, test } from "vitest";
import type { CompatRun, CompatUpdate, RequestAppData } from "./ports";
import { buildTurn } from "./turn-view";

const at = new Date("2026-01-10T12:00:00Z");
const app = { createdByRun: async () => ({ tasks: [], artifacts: [] }), describe: async () => new Map() } as unknown as RequestAppData;

const failed = (error: string): CompatRun => ({
  id: "run-1", userId: "u1", kind: "chat-turn", status: "failed", phase: null, conversationId: "c1", threadId: "t1",
  threadSituation: "completed" as CompatRun["threadSituation"], projectId: null, agentId: null, payload: { route: "steps", text: "leia a pagina" },
  meta: {}, result: null, error, createdAt: at, updatedAt: at, finishedAt: at, turnId: "msg-1", cancelRequested: false,
});

const turnOf = (error: string, updates: CompatUpdate[] = []) => buildTurn({ run: failed(error), updates, withTrace: false }, app);

describe("a mensagem do turno que falhou", () => {
  test("conteudo com ordens para o agente: codigo proprio e o motivo com a origem, mesmo com resposta pela metade", async () => {
    const origin = { source: "web" as const, tool: "web_fetch", address: "https://exemplo.test/pagina" };
    const draft: CompatUpdate = { seq: 1, type: "message", at, data: { role: "assistant", text: "Vou abrir a pagina." } };

    expect(await turnOf(promptInjectionMessage(origin), [draft]))
      .toMatchObject({ errorCode: "prompt_injection", message: promptInjectionText(origin) });
  });

  test("recusa por dado sensivel: com o tipo, o texto do tipo; a da roteadora nao promete que nada foi gravado", async () => {
    expect(await turnOf(sensitiveDataMessage("cpf"))).toMatchObject({ errorCode: "sensitive_data", message: sensitiveDataSavedText("cpf") });
    expect(await turnOf(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND)))
      .toMatchObject({ errorCode: "sensitive_data", message: ROUTER_SENSITIVE_DATA_TEXT });
  });
});

describe("quem respondeu o turno", () => {
  test("com o provedor, o modelo e o esforco com que respondeu, que o rodape da resposta mostra", async () => {
    const run = { ...failed(""), status: "succeeded" as const, error: null };
    const answered: CompatUpdate = { seq: 1, type: "answered.by", at, data: { provider: "openrouter", model: "x-ai/grok-4.7", effort: "high" } };

    expect((await buildTurn({ run, updates: [answered], withTrace: false }, app))?.answeredBy)
      .toEqual({ provider: "openrouter", model: "x-ai/grok-4.7", effort: "high" });
  });
});

describe("o turno que o produto abriu depois da decisao dos pedidos de aprovacao", () => {
  test("e marcado, para a tela nao mostrar o texto dele como mensagem da pessoa", async () => {
    const asked = { ...failed(""), status: "succeeded" as const, error: null };
    const continued = { ...asked, payload: { route: "steps", text: "Continuação automática.", continues: "run-0" } };

    expect((await buildTurn({ run: continued, updates: [], withTrace: false }, app))?.continuation).toBe(true);
    expect((await buildTurn({ run: asked, updates: [], withTrace: false }, app))?.continuation).toBeUndefined();
  });
});
