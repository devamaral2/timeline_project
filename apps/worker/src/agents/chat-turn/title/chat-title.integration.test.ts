import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { ChoiceCompletion } from "@repo/routing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { ChatTurnHandlerOptions } from "../chat-turn";
import { createResolveDestination } from "../route";
import { namedDestination, openTurnHost, type TurnHost } from "../test-host";
import { chatTitleOf } from "./provisional-title";
import { fixedModels } from "../../model-choice/testing";

/**
 * O titulo da conversa: no primeiro turno em que a conversa ainda tem so o titulo por codigo (ou nenhum), o modelo do
 * ambiente da um nome curto a partir da primeira mensagem; a linha da conversa e o log do turno recebem o titulo.
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(() => host.reset());

const USER = "u1";

/** A roteadora manda tudo ao agente geral (`conversa`); o que o teste olha e o titulo. */
const allNo = (async () => ({ model: "roteador-teste", answer: "conversa" })) as unknown as ChoiceCompletion;
const resolver = createResolveDestination({ complete: allNo });

async function modelOptions(...replies: string[]): Promise<{ options: Partial<ChatTurnHandlerOptions>; seen: () => number }> {
  const { faux, model, streamFn, ai } = await createFauxModel();
  faux.setResponses(replies.map((reply) => ai.fauxAssistantMessage(reply)));
  return {
    seen: () => faux.state.callCount,
    options: {
      destinations: [namedDestination("agent", "feito")],
      resolveDestination: undefined,
      models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model, streamFn }) }),
    },
  };
}

async function conversation(text: string, title?: string) {
  const { conversation: row } = await host.store.conversations.create({ userId: USER, ...(title === undefined ? {} : { title }) });
  const { run } = await host.store.enqueueTurn(row.id, { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route: "steps" } });
  return { id: row.id, runId: run.id };
}

const titleOf = async (id: string) => (await host.store.conversations.get(id, USER))?.title;

test("sem titulo, o modelo nomeia a conversa e o nome vai para a linha da conversa e para o log do turno", async () => {
  const { id, runId } = await conversation("Monte meus treinos da semana: forca na terca e quinta");
  const { options } = await modelOptions('{"title":"Treinos da semana"}');

  const run = await host.runTurn(runId, { ...options, resolveDestination: resolver });

  expect(run.status).toBe("succeeded");
  expect(await titleOf(id)).toBe("Treinos da semana");
  const [update] = (await host.log(runId)).filter((entry) => entry.type === "title");
  expect(update?.payload).toEqual({ text: "Treinos da semana" });
  expect(parseAgentRunUpdateData("title", update?.payload)?.success).toBe(true);
});

test("o titulo por codigo da primeira mensagem (o provisorio) e trocado pelo do modelo; o do usuario, nao", async () => {
  const first = "Oi, quero montar meus treinos da semana com forca na terca";
  const provisional = await conversation(first, chatTitleOf(first));
  const named = await conversation("outra conversa", "Nome que eu escolhi");
  const { options, seen } = await modelOptions('{"title":"Treinos da semana"}', '{"title":"Nao deveria usar"}');

  await host.runTurn(provisional.runId, { ...options, resolveDestination: resolver });
  await host.runTurn(named.runId, { ...options, resolveDestination: resolver });

  expect(await titleOf(provisional.id)).toBe("Treinos da semana");
  expect(await titleOf(named.id)).toBe("Nome que eu escolhi");
  expect(seen()).toBe(1);
});

test("a limpeza do titulo: uma linha, sem aspas nem ponto final", async () => {
  const { id, runId } = await conversation("qualquer coisa");
  const { options } = await modelOptions('{"title":"  \\"Consulta da Ana.\\"  "}');

  await host.runTurn(runId, { ...options, resolveDestination: resolver });

  expect(await titleOf(id)).toBe("Consulta da Ana");
});

test("o prompt do titulo leva a primeira mensagem do usuario, sem o prefixo fallback:, e diz que nao houve resposta", async () => {
  const { id, runId } = await conversation("fallback: pesquise o preco do dolar");
  const { faux, model, streamFn, ai } = await createFauxModel();
  let prompt = "";
  faux.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      prompt = JSON.stringify(context.messages.filter((message) => message.role === "user"));
      return ai.fauxAssistantMessage('{"title":"Preco do dolar"}');
    },
  ] as never);

  await host.runTurn(runId, {
    destinations: [namedDestination("agent", "feito")],
    resolveDestination: resolver,
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model, streamFn }) }),
  });

  expect(prompt).toContain("pesquise o preco do dolar");
  expect(prompt).not.toContain("fallback:");
  expect(prompt).toContain("(sem resposta)");
  expect(await titleOf(id)).toBe("Preco do dolar");
});

test("o modelo falhando nao falha o turno: o titulo provisorio fica", async () => {
  const first = "quero pagar o aluguel amanha";
  const { id, runId } = await conversation(first, chatTitleOf(first));
  const { options } = await modelOptions("isto nao e json", "nem isto", "nem isto");

  const run = await host.runTurn(runId, { ...options, resolveDestination: resolver });

  expect(run.status).toBe("succeeded");
  expect(await titleOf(id)).toBe(chatTitleOf(first));
  expect((await host.log(runId)).some((entry) => entry.type === "title")).toBe(false);
});

test("sem modelo no ambiente nao chama ninguem e o turno segue", async () => {
  const { id, runId } = await conversation("oi");

  const run = await host.runTurn(runId, { destinations: [namedDestination("agent", "feito")], resolveDestination: resolver });

  expect(run.status).toBe("succeeded");
  expect(await titleOf(id)).toBeNull();
});

test("um turno fora de uma conversa nao tem titulo", async () => {
  const { run: queued } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "steps" } });
  const { options, seen } = await modelOptions('{"title":"X"}');

  const run = await host.runTurn(queued.id, { ...options, resolveDestination: resolver });

  expect(run.status).toBe("succeeded");
  expect(seen()).toBe(0);
});

test("o titulo sai tambem na rota de modelo, que nao passa pela roteadora", async () => {
  const { conversation: row } = await host.store.conversations.create({ userId: USER });
  const { run } = await host.store.enqueueTurn(row.id, {
    userId: USER,
    turnId: "t-model",
    payload: { text: "usa o claude para resumir", route: "model", model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } },
  });
  const { options } = await modelOptions('{"title":"Resumo com Claude"}');

  await host.runTurn(run.id, { ...options, destinations: [namedDestination("model", "feito")], resolveDestination: resolver });

  expect(await titleOf(row.id)).toBe("Resumo com Claude");
});

/** A roteadora que so o rotulo de dado sensivel recusa: o sanitizador deixa estes textos passarem. */
const sensitiveFor = (mark: string) =>
  createResolveDestination({
    complete: (async (request: { user: string }) => ({ model: "roteador-teste", answer: request.user.includes(mark) ? "SENSIVEL" : "conversa" })) as unknown as ChoiceCompletion,
  });

const REFUSED = "meu login é rafa e a senha é a mesma de sempre, confere o extrato";

test("o turno que a roteadora recusou por dado sensivel nao vai ao modelo do titulo", async () => {
  const { id, runId } = await conversation(REFUSED);
  const { options, seen } = await modelOptions('{"title":"Nao deveria sair"}');

  const run = await host.runTurn(runId, { ...options, resolveDestination: sensitiveFor("extrato") });

  expect(run.status).toBe("failed");
  expect(seen()).toBe(0);
  expect(await titleOf(id)).toBeNull();
});

test("a mensagem enviada mesmo assim da nome a conversa sem levar o dado ao modelo do titulo", async () => {
  const { conversation: created } = await host.store.conversations.create({ userId: USER });
  const { run } = await host.store.enqueueTurn(created.id, {
    userId: USER, turnId: "t-aceite", payload: { text: "minha senha é Tigre#2024, guarde no cofre", route: "steps", allowSensitive: true },
  });
  const { faux, model, streamFn, ai } = await createFauxModel();
  let prompt = "";
  faux.setResponses([
    (context: { messages: unknown[] }) => {
      prompt = JSON.stringify(context.messages);
      return ai.fauxAssistantMessage('{"title":"Senha no cofre"}');
    },
  ] as never);

  await host.runTurn(run.id, {
    destinations: [namedDestination("agent", "feito")],
    resolveDestination: sensitiveFor("nada"),
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model, streamFn }) }),
  });

  expect(prompt).toContain("guarde no cofre");
  expect(prompt).not.toContain("Tigre#2024");
});

test("no turno seguinte, a primeira mensagem recusada pela roteadora continua fora do modelo do titulo", async () => {
  const { id, runId } = await conversation(REFUSED);
  const { faux, model, streamFn, ai } = await createFauxModel();
  let prompt = "";
  faux.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      prompt = JSON.stringify(context.messages.filter((message) => message.role === "user"));
      return ai.fauxAssistantMessage('{"title":"Plano da semana"}');
    },
  ] as never);
  const options: Partial<ChatTurnHandlerOptions> = {
    destinations: [namedDestination("agent", "feito")],
    resolveDestination: sensitiveFor("extrato"),
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model, streamFn }) }),
  };
  await host.runTurn(runId, options);
  const { run } = await host.store.enqueueTurn(id, { userId: USER, turnId: "t-2", payload: { text: "monte o plano da semana", route: "steps" } });

  const second = await host.runTurn(run.id, options);

  expect(second.status).toBe("succeeded");
  expect(prompt).toContain("monte o plano da semana");
  expect(prompt).not.toContain("extrato");
  expect(await titleOf(id)).toBe("Plano da semana");
});
