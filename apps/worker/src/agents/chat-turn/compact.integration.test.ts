import { createFauxModel } from "@repo/agents/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import { agentDestination } from "./destinations/agent";
import { openTurnHost, type TurnHost } from "./test-host";
import { fixedModels } from "../model-choice/testing";

/**
 * O `/compact [instrucao]` no handler do `chat-turn` (item 6.2 do TDD do servico do agente): resume a conversa e responde com
 * uma linha. Vale para os dois caminhos do agente porque o resumo mora na conversa e o historico sai dela; o caminho do servico
 * esta em `apps/worker/src/agents/general-agent/role-run.integration.test.ts`.
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
});

const USER = "u1";

async function faux() {
  const model = await createFauxModel();
  const options: Partial<ChatTurnHandlerOptions> = {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  };
  return { ...model, options };
}

async function turn(text: string, conversationId?: string) {
  if (conversationId) {
    const { run } = await host.store.enqueueTurn(conversationId, { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route: "steps" } });
    return run.id;
  }
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  return run.id;
}

/** Uma conversa com duas trocas ja respondidas. */
async function conversationWithTwoTurns(script: Awaited<ReturnType<typeof faux>>) {
  const { conversation } = await host.store.conversations.create({ userId: USER });
  for (const [question, answer] of [["pergunta um", "resposta um"], ["pergunta dois", "resposta dois"]] as const) {
    script.faux.setResponses([script.ai.fauxAssistantMessage(answer)]);
    await host.runTurn(await turn(question, conversation.id), script.options);
  }
  return conversation;
}

const summaryOf = async (conversationId: string) => (await host.store.conversations.get(conversationId, USER))?.meta.summary;

test("/compact resume as trocas da conversa e responde com uma linha de quanto ficou", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  const calls = script.faux.state.callCount;
  script.faux.setResponses([script.ai.fauxAssistantMessage("Resumo curto.")]);
  const id = await turn("/compact", conversation.id);

  const run = await host.runTurn(id, script.options);

  expect(run.status).toBe("succeeded");
  expect(run.result).toMatchObject({ text: "Conversa compactada: de ~13 para ~4 tokens." });
  expect(script.faux.state.callCount).toBe(calls + 1);
  const summary = (await summaryOf(conversation.id)) as { text: string; summarizedThroughTurnId: string };
  expect(summary.text).toBe("Resumo curto.");
  const turns = await host.store.runs.list(USER, { conversationId: conversation.id, kind: "chat-turn", order: "asc" });
  expect(summary.summarizedThroughTurnId).toBe(turns[1]?.id);
});

test("depois do /compact o proximo turno ve o resumo no lugar das trocas resumidas", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  script.faux.setResponses([script.ai.fauxAssistantMessage("Falamos de um e de dois.")]);
  await host.runTurn(await turn("/compact", conversation.id), script.options);
  let user = "";
  script.faux.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      user = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
      return script.ai.fauxAssistantMessage("ok");
    },
  ] as never);

  await host.runTurn(await turn("e agora?", conversation.id), script.options);

  expect(user).toContain("Falamos de um e de dois.");
  expect(user).toContain("e agora?");
  expect(user).not.toContain("pergunta um");
  expect(user).not.toContain("resposta dois");
  expect(user).not.toContain("/compact");
});

test("/compact com instrucao a manda ao prompt do resumo", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  let prompt = "";
  script.faux.setResponses([
    (context: { messages: { content: unknown }[] }) => {
      prompt = JSON.stringify(context.messages);
      return script.ai.fauxAssistantMessage("Resumo focado.");
    },
  ] as never);

  const run = await host.runTurn(await turn("/compact foque nas tarefas da casa", conversation.id), script.options);

  expect(run.result).toMatchObject({ text: expect.stringMatching(/^Conversa compactada: de ~\d+ para ~\d+ tokens\.$/) });
  expect(prompt).toContain("foque nas tarefas da casa");
  expect(prompt).toContain("pergunta um");
});

test("repetir o /compact sem troca nova nao gera resumo novo", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  script.faux.setResponses([script.ai.fauxAssistantMessage("Resumo curto.")]);
  await host.runTurn(await turn("/compact", conversation.id), script.options);
  const calls = script.faux.state.callCount;

  const again = await host.runTurn(await turn("/compact", conversation.id), script.options);
  const withInstruction = await host.runTurn(await turn("/compact foque em X", conversation.id), script.options);

  expect(script.faux.state.callCount).toBe(calls);
  expect(again.result).toMatchObject({ text: "Nada novo para compactar: a conversa já está resumida, em ~4 tokens." });
  expect(withInstruction.result).toMatchObject({ text: again.result && (again.result as { text: string }).text });
  expect((await summaryOf(conversation.id)) as { text: string }).toMatchObject({ text: "Resumo curto." });
});

test("com troca nova depois do resumo, o /compact resume de novo, incorporando o anterior", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  script.faux.setResponses([script.ai.fauxAssistantMessage("Resumo um.")]);
  await host.runTurn(await turn("/compact", conversation.id), script.options);
  script.faux.setResponses([script.ai.fauxAssistantMessage("resposta tres")]);
  await host.runTurn(await turn("pergunta tres", conversation.id), script.options);
  let prompt = "";
  script.faux.setResponses([
    (context: { messages: { content: unknown }[] }) => {
      prompt = JSON.stringify(context.messages);
      return script.ai.fauxAssistantMessage("Resumo dois.");
    },
  ] as never);

  await host.runTurn(await turn("/compact", conversation.id), script.options);

  expect(prompt).toContain("Resumo um.");
  expect(prompt).toContain("pergunta tres");
  expect(prompt).not.toContain("pergunta um");
  expect(await summaryOf(conversation.id)).toMatchObject({ text: "Resumo dois." });
});

test("/compact numa conversa sem trocas, ou sem conversa, nao chama o modelo", async () => {
  const script = await faux();
  const { conversation } = await host.store.conversations.create({ userId: USER });

  const empty = await host.runTurn(await turn("/compact", conversation.id), script.options);
  const alone = await host.runTurn(await turn("/compact"), script.options);

  expect(empty.result).toMatchObject({ text: "Nada para compactar: a conversa ainda não tem trocas." });
  expect(alone.result).toMatchObject({ text: "Não há conversa para compactar: o /compact vale dentro de uma conversa." });
  expect(script.faux.state.callCount).toBe(0);
});

test("o resumo que falha no /compact vira uma resposta, sem derrubar o turno nem gravar resumo", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  script.faux.setResponses([script.ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "fora do ar" })]);

  const run = await host.runTurn(await turn("/compact", conversation.id), script.options);

  expect(run.status).toBe("succeeded");
  expect(run.result).toMatchObject({ text: "Não consegui compactar a conversa agora. Tente de novo em instantes." });
  expect(await summaryOf(conversation.id)).toBeUndefined();
});

test("o comando nao vai ao destino: nao ha progresso do agente no log", async () => {
  const script = await faux();
  const conversation = await conversationWithTwoTurns(script);
  script.faux.setResponses([script.ai.fauxAssistantMessage("Resumo curto.")]);
  const id = await turn("/compact", conversation.id);

  await host.runTurn(id, script.options);

  expect((await host.log(id)).map((entry) => entry.type)).not.toContain("progress");
});
