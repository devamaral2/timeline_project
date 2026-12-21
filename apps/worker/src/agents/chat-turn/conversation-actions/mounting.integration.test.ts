import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { ChatTurnHandlerOptions } from "../chat-turn";
import { agentDestination } from "../destinations/agent";
import { modelDestination } from "../destinations/model";
import { writeDestination } from "../destinations/write";
import { openTurnHost, type TurnHost } from "../test-host";
import { SEND_TO_REVIEW_TOOL, SET_PROJECT_TOOL } from "./conversation-actions";
import { fixedModels } from "../../model-choice/testing";

/**
 * As ferramentas da conversa montadas nos tres perfis do chat que as tinham no fluxo antigo (agente geral, escrita e modo modelo
 * pelo pi), pelo laco de verdade do worker: o modelo roteirizado chama a ferramenta, a conversa muda no `agents.db` e o turno
 * fecha com a resposta dele.
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
  host.app.database.handle.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('PA1', 'u1', 'diario', 1, 'wave'), ('PA2', 'u1', 'Casa', 0, 'wave');
  `);
});

const USER = "u1";

async function faux(destination: ChatTurnHandlerOptions["destinations"] extends readonly (infer D)[] | undefined ? D : never, name: string) {
  const model = await createFauxModel();
  const options: Partial<ChatTurnHandlerOptions> = {
    destinations: [destination],
    resolveDestination: () => name,
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  };
  return { ...model, options };
}

async function chat(payload: Record<string, unknown> = {}) {
  const { conversation } = await host.store.conversations.create({ userId: USER });
  const { run } = await host.store.enqueueTurn(conversation.id, { userId: USER, turnId: "t1", payload: { text: "poe esta conversa no projeto Casa", route: "steps", ...payload } });
  return { conversation, runId: run.id };
}

const conversationOf = async (id: string) => (await host.store.conversations.get(id, USER))!;

for (const [label, destination, name, payload] of [
  ["o agente geral", agentDestination, "agent", {}],
  ["a escrita", writeDestination, "write", {}],
  ["o modo modelo", modelDestination, "model", { route: "model", model: { provider: "anthropic", model: "faux", effort: "medium" } }],
] as const) {
  test(`${label}: o modelo ve as duas ferramentas, poe a conversa no projeto e o turno fecha com a resposta dele`, async () => {
    const { faux: script, ai, options } = await faux(destination, name);
    let seen: ReturnType<typeof systemSeenBy> | undefined;
    script.setResponses([
      (context: never) => {
        seen = systemSeenBy(context);
        return ai.fauxAssistantMessage([ai.fauxToolCall(SET_PROJECT_TOOL, { project: "casa" } as never, { id: "p1" })], { stopReason: "toolUse" });
      },
      ...(name === "write" ? [ai.fauxAssistantMessage([ai.fauxToolCall("apply_changes", { tasks: [{ name: "Estudar", status: "todo" }] } as never, { id: "w1" })], { stopReason: "toolUse" })] : []),
      ai.fauxAssistantMessage("Pronto, a conversa está no projeto Casa."),
    ] as never);
    const { conversation, runId } = await chat(payload);

    const run = await host.runTurn(runId, options);

    expect(run.status).toBe("succeeded");
    expect(run.result).toMatchObject({ text: "Pronto, a conversa está no projeto Casa." });
    expect(seen?.tools).toEqual(expect.arrayContaining([SET_PROJECT_TOOL, SEND_TO_REVIEW_TOOL]));
    expect(seen?.text).toContain(SET_PROJECT_TOOL);
    expect((await conversationOf(conversation.id)).projectId).toBe("PA2");
    const finished = (await host.log(runId)).filter((entry) => entry.type === "message");
    expect(finished.length).toBeGreaterThan(0);
  });
}

test("o agente geral manda a conversa para revisao e a leitura do turno fica `to_review`", async () => {
  const { faux: script, ai, options } = await faux(agentDestination, "agent");
  script.setResponses([
    ai.fauxAssistantMessage([ai.fauxToolCall(SEND_TO_REVIEW_TOOL, {} as never, { id: "r1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("Mandei para revisão."),
  ] as never);
  const { conversation, runId } = await chat({ text: "manda esta conversa para revisão" });

  const run = await host.runTurn(runId, options);

  expect(run.status).toBe("succeeded");
  expect((await host.store.threads.get(conversation.id, USER))?.situation).toBe("awaiting_review");
});

test("execucao sem conversa: o modelo nao recebe as ferramentas", async () => {
  const { faux: script, ai, options } = await faux(agentDestination, "agent");
  let seen: ReturnType<typeof systemSeenBy> | undefined;
  script.setResponses([
    (context: never) => {
      seen = systemSeenBy(context);
      return ai.fauxAssistantMessage("ok");
    },
  ] as never);
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "steps" } });

  await host.runTurn(run.id, options);

  expect(seen?.tools).not.toContain(SET_PROJECT_TOOL);
  expect(seen?.tools).not.toContain(SEND_TO_REVIEW_TOOL);
});
