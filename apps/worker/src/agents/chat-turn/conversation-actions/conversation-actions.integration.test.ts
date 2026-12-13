import type { AnyAgentTool } from "@repo/agents";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { openTurnHost, type TurnHost } from "../test-host";
import {
  CONVERSATION_ACTIONS_CAPABILITY,
  createConversationActionsCapability,
  SEND_TO_REVIEW_TOOL,
  SET_PROJECT_TOOL,
} from "./conversation-actions";

/**
 * As duas ferramentas do chat sobre a propria conversa, sobre um `agents.db` e um `app.db` de verdade: o projeto vem do
 * catalogo do usuario da execucao, a conversa e a da execucao (nenhum argumento a escolhe) e repetir a chamada nao desfaz o
 * que a pessoa fez no app depois.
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
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES
      ('PA1', 'u1', 'diario', 1, 'wave'), ('PA2', 'u1', 'Casa', 0, 'wave'), ('PA3', 'u1', 'Trabalho da casa', 0, 'wave'),
      ('PB1', 'u2', 'diario', 1, 'wave'), ('PB2', 'u2', 'Segredo', 0, 'wave');
  `);
});

const USER = "u1";

async function open(options: { conversation?: boolean; meta?: Record<string, unknown> } = {}) {
  const conversation = options.conversation === false ? undefined : (await host.store.conversations.create({ userId: USER, meta: options.meta })).conversation;
  const { run } = conversation
    ? await host.store.enqueueTurn(conversation.id, { userId: USER, turnId: `t-${Math.random()}`, payload: { text: "oi", route: "steps" } })
    : await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "steps" } });
  const capability = createConversationActionsCapability({ store: host.store, projects: new SqliteProjectQuery(host.app.db), run });
  return { conversation, run, capability };
}

const toolOf = (capability: { tools?: readonly AnyAgentTool[] } | undefined, name: string): AnyAgentTool => {
  const tool = capability?.tools?.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`sem a ferramenta ${name}`);
  return tool;
};
const textOf = (result: { content: readonly { type: string; text?: string }[] }) => result.content.map((block) => block.text ?? "").join("");
const conversationOf = async (id: string) => (await host.store.conversations.get(id, USER))!;

describe("set_conversation_project", () => {
  test("poe a conversa no projeto pelo nome, sem ligar para caixa nem acento", async () => {
    const { conversation, capability } = await open();

    const result = await toolOf(capability, SET_PROJECT_TOOL).execute("c1", { project: "CASA" } as never);

    expect(textOf(result)).toBe("A conversa está no projeto Casa.");
    expect((await conversationOf(conversation!.id)).projectId).toBe("PA2");
  });

  test("de dois nomes que se contem, vale o que a pessoa disse inteiro", async () => {
    const { conversation, capability } = await open();
    await toolOf(capability, SET_PROJECT_TOOL).execute("c1", { project: "trabalho da casa" } as never);
    expect((await conversationOf(conversation!.id)).projectId).toBe("PA3");
  });

  test("projeto que nao existe: erro com os projetos que existem, a conversa fica onde estava e nenhum projeto nasce", async () => {
    const { conversation, capability } = await open();

    await expect(toolOf(capability, SET_PROJECT_TOOL).execute("c1", { project: "Marte" } as never)).rejects.toThrow(
      'Não encontrei o projeto "Marte". Os projetos que existem: diario, Casa, Trabalho da casa.',
    );

    expect((await conversationOf(conversation!.id)).projectId).toBeNull();
    expect(host.app.database.handle.prepare("SELECT count(*) AS n FROM projects WHERE user_id = 'u1'").get()).toEqual({ n: 3 });
  });

  test("projeto de outro usuario: recusado como se nao existisse, sem revelar o nome", async () => {
    const { conversation, capability } = await open();

    const failure = await toolOf(capability, SET_PROJECT_TOOL).execute("c1", { project: "Segredo" } as never).catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('Não encontrei o projeto "Segredo".');
    expect((failure as Error).message).not.toMatch(/existem:.*Segredo/);
    expect((failure as Error).message).toContain("Os projetos que existem: diario, Casa, Trabalho da casa.");
    expect((await conversationOf(conversation!.id)).projectId).toBeNull();
  });

  test("argumento vazio ou sem nome: erro de entrada", async () => {
    const { capability } = await open();
    await expect(toolOf(capability, SET_PROJECT_TOOL).execute("c1", { project: "  " } as never)).rejects.toThrow(/project/);
    await expect(toolOf(capability, SET_PROJECT_TOOL).execute("c2", {} as never)).rejects.toThrow(/project/);
  });

  test("a mesma chamada repetida (retomada) devolve o mesmo resultado e nao desfaz o que a pessoa mudou depois", async () => {
    const { conversation, capability } = await open();
    const tool = toolOf(capability, SET_PROJECT_TOOL);
    const first = await tool.execute("c1", { project: "Casa" } as never);

    // A pessoa tirou a conversa do projeto no app antes de a execucao retomar.
    await host.store.conversations.update(conversation!.id, { projectId: "PA1" }, USER);
    const replay = await tool.execute("c1", { project: "Casa" } as never);

    expect(textOf(replay)).toBe(textOf(first));
    expect((await conversationOf(conversation!.id)).projectId).toBe("PA1");
  });

  test("uma chamada nova (outro toolCallId) aplica de novo", async () => {
    const { conversation, capability } = await open();
    const tool = toolOf(capability, SET_PROJECT_TOOL);
    await tool.execute("c1", { project: "Casa" } as never);
    await tool.execute("c2", { project: "Trabalho da casa" } as never);
    expect((await conversationOf(conversation!.id)).projectId).toBe("PA3");
  });

  test("so mexe na conversa da execucao: nao ha argumento para escolher outra", async () => {
    const { capability } = await open();
    const other = (await host.store.conversations.create({ userId: USER })).conversation;
    await toolOf(capability, SET_PROJECT_TOOL).execute("c1", { project: "Casa", conversationId: other.id } as never).catch(() => undefined);
    expect((await conversationOf(other.id)).projectId).toBeNull();
    expect(JSON.stringify(toolOf(capability, SET_PROJECT_TOOL).parameters)).not.toContain("conversationId");
  });
});

describe("send_conversation_to_review", () => {
  test("a thread da conversa vai para Aguardando revisao, como o PUT skip-review com o turno aberto, e a meta da conversa nao muda", async () => {
    const { conversation, capability } = await open({ meta: { title: "x" } });
    await host.store.threads.setSituation(conversation!.id, "reserved", USER);

    const result = await toolOf(capability, SEND_TO_REVIEW_TOOL).execute("r1", {} as never);

    expect(textOf(result)).toBe("A conversa está para revisão: Revisada e Guardada ficaram desligadas.");
    expect((await host.store.threads.get(conversation!.id, USER))?.situation).toBe("awaiting_review");
    expect((await conversationOf(conversation!.id)).meta).toEqual({ title: "x" });
  });

  test("repetir a mesma chamada nao desfaz a escolha que a pessoa fez depois no app", async () => {
    const { conversation, capability } = await open();
    const tool = toolOf(capability, SEND_TO_REVIEW_TOOL);
    await tool.execute("r1", {} as never);
    await host.store.threads.setSituation(conversation!.id, "finished", USER);

    await tool.execute("r1", {} as never);

    expect((await host.store.threads.get(conversation!.id, USER))?.situation).toBe("finished");
  });

  test("a conversa sumiu: erro claro", async () => {
    const { conversation, capability } = await open();
    await host.store.conversations.delete(conversation!.id, USER);
    await expect(toolOf(capability, SEND_TO_REVIEW_TOOL).execute("r1", {} as never)).rejects.toThrow(/conversation/i);
  });
});

describe("a capability", () => {
  test("tem as duas ferramentas e a instrucao que diz quando usa-las", async () => {
    const { capability } = await open();
    expect(capability?.name).toBe(CONVERSATION_ACTIONS_CAPABILITY);
    expect(capability?.tools?.map((tool) => tool.name)).toEqual([SET_PROJECT_TOOL, SEND_TO_REVIEW_TOOL]);
    expect(capability?.instruction).toContain(SET_PROJECT_TOOL);
    expect(capability?.instruction).toContain("Never call it on your own initiative");
  });

  test("execucao sem conversa: nao ha capability", async () => {
    const { capability } = await open({ conversation: false });
    expect(capability).toBeUndefined();
  });
});
