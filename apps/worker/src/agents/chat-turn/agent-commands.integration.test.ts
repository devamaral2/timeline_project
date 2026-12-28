import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { type AgentFeatureId, defaultFeaturesOf } from "@repo/contracts";
import { readPersonAgents, removePersonAgent, updatePersonAgent } from "@repo/domain";
import { SqlitePersonAgentStore } from "@repo/domain/persistence";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { roleTurnOptions } from "../general-agent/testing";
import { GMAIL_META_KEY } from "./gmail";
import { openTurnHost, type TurnHost } from "./test-host";

/** Os comandos com barra que a pessoa desligou num agente (ADR 0096): vale o ultimo agente que respondeu na conversa. */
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
const people = () => new SqlitePersonAgentStore(host.app.database);
/** O agente que o Roteador de mentira escolhe sem chave nenhuma. */
const reviewer = async () => (await readPersonAgents(people(), USER)).agents.find((agent) => agent.name === "Revisor")?.id as string;
const turnOff = async (...off: AgentFeatureId[]) =>
  updatePersonAgent(people(), USER, await reviewer(), { features: defaultFeaturesOf("organizador").filter((id) => !off.includes(id)) });

const newConversation = async () => (await host.store.conversations.create({ userId: USER, title: "Conversa" })).conversation.id;
const meta = async (id: string) => (await host.store.conversations.get(id, USER))?.meta ?? {};

/** Um turno da conversa: o que a pessoa leu, e as ferramentas do modelo quando ele foi chamado. */
async function say(conversationId: string, text: string, route: "steps" | "model" = "steps") {
  const model = await createFauxModel();
  let tools: string[] | undefined;
  model.faux.setResponses([
    ((context: never) => {
      tools = systemSeenBy(context).tools;
      return model.ai.fauxAssistantMessage("respondi");
    }) as never,
  ]);
  const { run } = await host.store.enqueueTurn(conversationId, { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route } });
  const finished = await host.runTurn(run.id, roleTurnOptions(model));
  expect(finished.status).toBe("succeeded");
  return { text: (finished.result as { text: string }).text, tools };
}

test("o /email desligado no agente da conversa nao roda, diz por que e nao marca a conversa", async () => {
  await turnOff("command.email");
  const conversation = await newConversation();
  await say(conversation, "confira isto");

  const refused = await say(conversation, "/email ha algo novo?");
  const next = await say(conversation, "e agora?");

  expect(refused.tools).toBeUndefined();
  expect(refused.text).toBe("O /email está desligado no agente Revisor, que atende esta conversa. Para usar, ligue o comando em Agentes ou comece outra conversa.");
  expect(await meta(conversation)).not.toHaveProperty(GMAIL_META_KEY);
  expect(next.tools).not.toContain("search_emails");
});

test("o /compact desligado nao resume, e o comando recusado no meio nao apaga quem atende a conversa", async () => {
  await turnOff("command.compact", "command.email");
  const conversation = await newConversation();
  await say(conversation, "confira isto");

  expect((await say(conversation, "/gmail")).text).toContain("O /email está desligado");
  expect((await say(conversation, "/compact foque em X")).text).toContain("O /compact está desligado no agente Revisor");
  expect(await meta(conversation)).not.toHaveProperty("summary");
});

test("vale o ajuste de agora, nao o de quando o agente respondeu", async () => {
  const conversation = await newConversation();
  await turnOff("command.email");
  await say(conversation, "confira isto");
  await updatePersonAgent(people(), USER, await reviewer(), { features: null });

  const { tools } = await say(conversation, "/email ha algo novo?");

  expect(tools).toContain("search_emails");
  expect(await meta(conversation)).toMatchObject({ [GMAIL_META_KEY]: true });
});

test("na conversa que ja ligou o Gmail nenhum agente atende, e o comando desligado no ultimo deles vale", async () => {
  await turnOff("command.compact");
  const conversation = await newConversation();
  await say(conversation, "confira isto");
  await say(conversation, "/email ha algo novo?");
  await turnOff("command.compact", "command.email");

  expect((await say(conversation, "/compact")).text).not.toContain("está desligado");
  expect((await say(conversation, "/email e agora?")).tools).toContain("search_emails");
});

test("sem agente na conversa, ou com ele removido, o comando segue livre", async () => {
  await turnOff("command.email");
  const fresh = await say(await newConversation(), "/email ha algo novo?");
  const conversation = await newConversation();
  await say(conversation, "confira isto");
  await removePersonAgent(people(), USER, await reviewer());
  const orphan = await say(conversation, "/email ha algo novo?");

  expect(fresh.tools).toContain("search_emails");
  expect(orphan.tools).toContain("search_emails");
});
