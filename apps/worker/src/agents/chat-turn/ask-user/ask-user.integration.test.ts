import type { AnyAgentTool } from "@repo/agents";
import { frameContent } from "@repo/runtime/content-frame";
import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { ChatTurnHandlerOptions } from "../chat-turn";
import { agentDestination } from "../destinations/agent";
import { modelDestination } from "../destinations/model";
import { writeDestination } from "../destinations/write";
import { openTurnHost, type TurnHost } from "../test-host";
import { ASK_USER_CAPABILITY, ASK_USER_TOOL, createAskUserCapability } from "./ask-user";
import { fixedModels } from "../../model-choice/testing";

/**
 * A ferramenta `ask_user` (ADR 0046): o agente do chat para numa pergunta. O turno acaba com a pergunta como resposta, a execucao
 * fica Aguardando resposta e a mensagem seguinte da pessoa a fecha. Sobre `agents.db` e `app.db` de verdade, pelo laco do worker.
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

async function faux(destination: ChatTurnHandlerOptions["destinations"] extends readonly (infer D)[] | undefined ? D : never, name: string) {
  const model = await createFauxModel();
  const options: Partial<ChatTurnHandlerOptions> = {
    destinations: [destination],
    resolveDestination: () => name,
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  };
  return { ...model, options };
}

async function chat(text: string, turnId = "t1", conversationId?: string) {
  const conversation = conversationId ? { id: conversationId } : (await host.store.conversations.create({ userId: USER })).conversation;
  const { run } = await host.store.enqueueTurn(conversation.id, { userId: USER, turnId, payload: { text, route: "steps" } });
  return { conversation, runId: run.id };
}

const assistantTexts = async (runId: string) =>
  (await host.store.log.read(runId))
    .filter((entry) => entry.type === "message")
    .map((entry) => (entry.payload as { message: { role: string; content: { type: string; text?: string }[] } }).message)
    .filter((message) => message.role === "assistant")
    .map((message) => message.content.map((block) => block.text ?? "").join(""));

describe("o turno que termina com a pergunta", () => {
  test("o agente chama ask_user: o turno acaba ali, a pergunta e a resposta e a execucao fica Aguardando resposta", async () => {
    const { faux: script, ai, options } = await faux(agentDestination, "agent");
    // Uma unica resposta roteirizada: se o laco seguisse para o modelo depois da ferramenta, o teste falharia.
    script.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall(ASK_USER_TOOL, { question: "Em qual projeto coloco a tarefa?" } as never, { id: "q1" })], { stopReason: "toolUse" })] as never);
    const { conversation, runId } = await chat("cria uma tarefa de estudar");
    await host.store.threads.setSituation(conversation.id, "reserved", USER);

    const run = await host.runTurn(runId, options);

    expect(run).toMatchObject({ status: "awaiting_user", finishedAt: null, error: null, result: { text: "Em qual projeto coloco a tarefa?" } });
    expect((await host.store.jobs.forRun(runId))?.status).toBe("succeeded");
    // A pergunta e a ultima fala do agente no log: e o que a conversa e a leitura mostram.
    expect((await assistantTexts(runId)).at(-1)).toBe("Em qual projeto coloco a tarefa?");
    const thread = await host.store.threads.summary(conversation.id, USER);
    expect(thread?.lastRun).toMatchObject({ id: runId, status: "awaiting_user" });
    // O status nao e a situacao: reservar, revisar e finalizar seguem sendo da pessoa.
    expect((await host.store.threads.get(conversation.id, USER))?.situation).toBe("reserved");
  });

  test("a mensagem seguinte fecha a execucao que perguntou como concluida, a thread passa a mostrar a nova e o agente ve a pergunta no historico", async () => {
    const first = await faux(agentDestination, "agent");
    first.faux.setResponses([first.ai.fauxAssistantMessage([first.ai.fauxToolCall(ASK_USER_TOOL, { question: "Qual projeto?" } as never, { id: "q1" })], { stopReason: "toolUse" })] as never);
    const { conversation, runId: asked } = await chat("cria uma tarefa de estudar");
    await host.runTurn(asked, first.options);

    const { runId: answered } = await chat("no projeto Casa", "t2", conversation.id);
    expect(await host.store.runs.get(asked)).toMatchObject({ status: "succeeded", result: { text: "Qual projeto?" } });
    expect((await host.store.runs.get(asked))?.finishedAt).not.toBeNull();
    expect((await host.store.threads.summary(conversation.id, USER))?.lastRun).toMatchObject({ id: answered, status: "queued" });

    const second = await faux(agentDestination, "agent");
    let seen: ReturnType<typeof systemSeenBy> | undefined;
    let userMessage = "";
    second.faux.setResponses([
      (context: { messages: { role: string; content: unknown }[] }) => {
        seen = systemSeenBy(context as never);
        userMessage = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
        return second.ai.fauxAssistantMessage("Feito, na Casa.");
      },
    ] as never);
    const run = await host.runTurn(answered, second.options);

    expect(run).toMatchObject({ status: "succeeded", result: { text: "Feito, na Casa." } });
    const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
    expect(seen?.text).not.toContain("cria uma tarefa de estudar");
    expect(userMessage).toContain(inJson(frameContent("conversa anterior, pessoa", "cria uma tarefa de estudar")));
    expect(userMessage).toContain(inJson(frameContent("conversa anterior, agente", "Qual projeto?")));
    expect((await host.store.threads.summary(conversation.id, USER))?.lastRun).toMatchObject({ id: answered, status: "succeeded" });
  });

  test("uma conversa sem pergunta segue concluindo o turno", async () => {
    const { faux: script, ai, options } = await faux(agentDestination, "agent");
    script.setResponses([ai.fauxAssistantMessage("Oi!")] as never);
    const { runId } = await chat("oi");

    expect(await host.runTurn(runId, options)).toMatchObject({ status: "succeeded", result: { text: "Oi!" } });
  });
});

describe("onde a ferramenta existe", () => {
  for (const [label, destination, name, payload] of [
    ["o agente geral", agentDestination, "agent", {}],
    ["a escrita", writeDestination, "write", {}],
    ["o modo modelo", modelDestination, "model", { route: "model", model: { provider: "anthropic", model: "faux", effort: "medium" } }],
  ] as const) {
    test(`${label}: o modelo ve a ferramenta e a instrucao dela`, async () => {
      const { faux: script, ai, options } = await faux(destination, name);
      let seen: ReturnType<typeof systemSeenBy> | undefined;
      script.setResponses([
        (context: never) => {
          seen = systemSeenBy(context);
          return ai.fauxAssistantMessage("ok");
        },
      ] as never);
      const { conversation } = await host.store.conversations.create({ userId: USER });
      const { run } = await host.store.enqueueTurn(conversation.id, { userId: USER, turnId: "t1", payload: { text: "oi", route: "steps", ...payload } });

      await host.runTurn(run.id, options);

      expect(seen?.tools).toContain(ASK_USER_TOOL);
      expect(seen?.text).toContain(ASK_USER_TOOL);
    });
  }

  test("execucao sem conversa (nao ha onde a pessoa responder): o modelo nao recebe a ferramenta", async () => {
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

    expect(seen?.tools).not.toContain(ASK_USER_TOOL);
  });
});

describe("a capability ask-user", () => {
  async function open() {
    const { conversation } = await host.store.conversations.create({ userId: USER });
    const { run } = await host.store.enqueueTurn(conversation.id, { userId: USER, turnId: "t1", payload: { text: "oi", route: "steps" } });
    return { run, capability: createAskUserCapability({ store: host.store, run }) };
  }
  const toolOf = (capability: { tools?: readonly AnyAgentTool[] } | undefined): AnyAgentTool => {
    const tool = capability?.tools?.find((candidate) => candidate.name === ASK_USER_TOOL);
    if (!tool) throw new Error("sem a ferramenta");
    return tool;
  };

  test("encerra o turno: o resultado pede ao laco parar e guarda a pergunta na execucao", async () => {
    const { run, capability } = await open();

    const result = await toolOf(capability).execute("q1", { question: "  Qual projeto?  " } as never);

    expect(capability?.name).toBe(ASK_USER_CAPABILITY);
    expect(result).toMatchObject({ terminate: true });
    expect((await host.store.runs.get(run.id))?.meta).toMatchObject({ askUser: { question: "Qual projeto?", toolCallId: "q1" } });
  });

  test("a mesma chamada repetida (retomada) nao muda nada; uma segunda pergunta no mesmo turno nao troca a primeira", async () => {
    const { run, capability } = await open();
    const tool = toolOf(capability);
    await tool.execute("q1", { question: "Qual projeto?" } as never);

    await tool.execute("q1", { question: "Qual projeto?" } as never);
    const second = await tool.execute("q2", { question: "E a data?" } as never);

    expect(second).toMatchObject({ terminate: true });
    expect((await host.store.runs.get(run.id))?.meta).toMatchObject({ askUser: { question: "Qual projeto?", toolCallId: "q1" } });
  });

  test("pergunta vazia e erro de entrada, e nada fica guardado", async () => {
    const { run, capability } = await open();

    await expect(toolOf(capability).execute("q1", { question: "   " } as never)).rejects.toThrow(/question/);

    expect((await host.store.runs.get(run.id))?.meta).not.toHaveProperty("askUser");
  });

  test("sem conversa nao ha capability", async () => {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "steps" } });

    expect(createAskUserCapability({ store: host.store, run })).toBeUndefined();
  });
});
