import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { type AgentFeatureId, featuresOf, type PersonAgentDto } from "@repo/contracts";
import { installPersonSkill, readPersonAgents, updatePersonAgent } from "@repo/domain";
import { SqlitePersonAgentStore, SqlitePersonSkillStore } from "@repo/domain/persistence";
import type { ChoiceCompletion, ChoiceRequest } from "@repo/routing";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { roleTurnOptions } from "../general-agent/testing";
import { agentDestination } from "./destinations/agent";
import { GMAIL_META_KEY } from "./gmail";
import { createResolveDestination, recordedDecision } from "./route";
import { openTurnHost, type TurnHost } from "./test-host";

/**
 * O comando de uma skill ou de um servidor MCP no turno (ADR 0106): so um agente que o tem atende, o pedido manda carregar a skill
 * e, sem ninguem, a pessoa le por que. Os agentes prontos: Programador (coder), Pesquisador (researcher) e Revisor (organizador).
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
const people = () => new SqlitePersonAgentStore(host.app.database);
const agent = async (name: string): Promise<PersonAgentDto> => (await readPersonAgents(people(), USER)).agents.find((candidate) => candidate.name === name)!;
const update = async (name: string, change: Parameters<typeof updatePersonAgent>[3]) => updatePersonAgent(people(), USER, (await agent(name)).id, change);
const turnOff = async (name: string, ...off: AgentFeatureId[]) => {
  const { access } = await agent(name);
  return update(name, { features: featuresOf(access!).filter((id) => !off.includes(id)) });
};
const newConversation = async () => (await host.store.conversations.create({ userId: USER, title: "Conversa" })).conversation.id;

const answers = (label: string) => vi.fn(async (_request: ChoiceRequest) => ({ model: "roteador-teste", answer: label }));
const silent = () => vi.fn(async (_request: ChoiceRequest) => ({ answer: null, reason: "timeout" as const }));

/** Um turno: a decisao gravada, o que o Roteador leu e o que o agente leu. */
async function say(text: string, router: ReturnType<typeof answers> | ReturnType<typeof silent> = answers("conversa"), conversationId?: string) {
  const model = await createFauxModel();
  let seen: { prompt: string; system: string } | undefined;
  model.faux.setResponses([
    ((context: { messages: { role: string }[] }) => {
      seen = { prompt: JSON.stringify(context.messages.filter((message) => message.role === "user")), system: systemSeenBy(context).text };
      return model.ai.fauxAssistantMessage("respondi");
    }) as never,
  ]);
  const { run } = await host.store.enqueueTurn(conversationId ?? (await newConversation()), { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route: "steps" } });
  const finished = await host.runTurn(run.id, {
    ...roleTurnOptions(model),
    destinations: [agentDestination],
    resolveDestination: createResolveDestination({ complete: router as unknown as ChoiceCompletion }),
  });
  expect(finished.status).toBe("succeeded");
  const decision = await recordedDecision({ store: host.store, run } as never);
  return { text: (finished.result as { text: string }).text, seen, decision, responder: decision?.agent?.name };
}

test("a skill de um agente so vai direto a ele, sem o Roteador, e com o retrato dele", async () => {
  const router = answers("agente_3");

  const { decision, responder } = await say("/tdd corrija o login", router);

  expect(router).not.toHaveBeenCalled();
  expect(responder).toBe("Programador");
  expect(decision).toMatchObject({ destination: "agent", source: "forced", reason: "command", role: "coder" });
});

test("a skill de varios: o Roteador escolhe so entre eles, le o pedido sem o comando e nao pode perguntar", async () => {
  await turnOff("Pesquisador", "skill.grilling");
  const router = answers("agente_2");

  const { decision, responder } = await say("/grilling o meu plano de estudos", router);

  const request = router.mock.calls[0]![0];
  expect(request.choices).toEqual(["SENSIVEL", "agente_1", "agente_2"]);
  expect(request.user).toContain("<pedido>\no meu plano de estudos\n</pedido>");
  expect(request.user).not.toContain("Pesquisador");
  expect(responder).toBe("Revisor");
  expect(decision).toMatchObject({ source: "router", reason: "command", role: "organizador" });
});

test("sem resposta do Roteador, ou com um rotulo que nao foi oferecido, segue com quem tem a skill", async () => {
  const conversation = await newConversation();
  await say("ache o preco", answers("agente_2"), conversation);

  // Quem respondeu por ultimo na conversa, porque ele tem a skill.
  expect((await say("/web-research e o do ano passado?", silent(), conversation)).responder).toBe("Pesquisador");
  // Numa conversa nova, o primeiro da lista.
  expect((await say("/web-research o preco do dolar", silent())).responder).toBe("Programador");
  expect((await say("/web-research o preco do dolar", answers("conversa"))).responder).toBe("Programador");
});

test("o agente que montou a skill le a ordem de carrega-la; o que ficou sem ela le que deve dizer isso", async () => {
  const mounted = await say("/grilling o meu plano", answers("agente_3"));
  expect(mounted.seen?.system).toContain("<name>grilling</name>");
  expect(mounted.seen?.prompt).toContain("/grilling o meu plano");
  expect(mounted.seen?.prompt).toContain("carregue-a com read_skill");
  expect(mounted.seen?.prompt).not.toContain("Ela não escreveu mais nada");
  expect((await say("/grilling", answers("agente_3"))).seen?.prompt).toContain("Ela não escreveu mais nada");

  // Aqui nao ha computador: o Programador roda sem as skills de codigo.
  const missing = await say("/tdd corrija o login");
  expect(missing.seen?.system).not.toContain("<name>tdd</name>");
  expect(missing.seen?.prompt).toContain("neste pedido você está sem isso");
  expect(missing.seen?.prompt).not.toContain("carregue-a");
});

test("a mensagem comum nao ganha nota nenhuma", async () => {
  const { seen } = await say("explique o /tdd", answers("agente_3"));

  expect(seen?.prompt).not.toContain("A pessoa chamou");
});

test("sem nenhum agente com a skill, ninguem roda e a pessoa le onde ligar", async () => {
  await turnOff("Programador", "skill.tdd");
  const router = answers("agente_1");

  const { text, seen, decision } = await say("/tdd corrija o login", router);

  expect(text).toBe("Nenhum agente seu pode usar o /tdd agora. Ligue em Agentes o que ele precisa e mande de novo.");
  expect(router).not.toHaveBeenCalled();
  expect([seen, decision]).toEqual([undefined, undefined]);
});

test("com o Programador no Claude (local) e sem outro dono, a mensagem segue ao Roteador como foi escrita", async () => {
  await update("Programador", { model: { provider: "claude_code", model: "opus", effort: "medium" } });
  const router = answers("agente_2");

  const { responder, decision, seen } = await say("/tdd corrija o login", router);

  expect(router.mock.calls[0]![0].user).toContain("<pedido>\n/tdd corrija o login\n</pedido>");
  expect([responder, decision?.reason === "command"]).toEqual(["Pesquisador", false]);
  expect(seen?.prompt).not.toContain("A pessoa chamou");
});

test("a skill que so a Conversa oferece e atendida por ela", async () => {
  await turnOff("Programador", "skill.web-research");
  await turnOff("Pesquisador", "skill.web-research");
  const router = answers("agente_1");

  const { decision, seen } = await say("/web-research o preco do dolar", router);

  expect(router).not.toHaveBeenCalled();
  expect(decision).toMatchObject({ destination: "agent", role: "researcher", reason: "command" });
  expect(decision).not.toHaveProperty("agent");
  expect(seen?.prompt).toContain("carregue-a com read_skill");
});

test("o servidor MCP com chave pede a chave antes de ligar o computador; o sem chave vai a quem o tem", async () => {
  expect((await say("/github abra uma issue")).text).toBe("O /github precisa da sua chave do serviço GitHub. Salve no Vault e mande de novo.");

  const { responder, seen } = await say("/context7 como usar o zod", answers("agente_2"));
  expect(responder).toBe("Pesquisador");
  // Este ambiente de teste nao tem MCP nenhum ligado.
  expect(seen?.prompt).toContain('o servidor MCP \\"context7\\" com /context7, mas neste pedido você está sem isso');
});

test("na conversa com o Gmail nenhum agente atende: o comando e recusado, e a conversa segue", async () => {
  const conversation = await newConversation();
  await host.store.conversations.update(conversation, { meta: { [GMAIL_META_KEY]: true } }, USER);

  const { text, seen } = await say("/grilling o meu plano", answers("agente_1"), conversation);

  expect(text).toBe("Esta conversa usa o Gmail, e nela os seus agentes não atendem. Para usar o /grilling, comece outra conversa.");
  expect(seen).toBeUndefined();
  expect((await say("/etc/hosts esta errado", answers("conversa"), conversation)).text).toBe("respondi");
});

test("a skill instalada vai a quem a ligou, tambem com o nome de um comando do app", async () => {
  const install = (name: string) =>
    installPersonSkill(new SqlitePersonSkillStore(host.app.database), USER, {
      name, description: `Use para ${name}.`, source: "dono/skills", path: name, commit: "a".repeat(40), tree: "b".repeat(40), onlyWhenAsked: true, needsComputer: false, files: { "SKILL.md": `Passos de ${name}.` },
    });
  const [recipes, providers] = [await install("receitas"), await install("providers")];
  await update("Revisor", { skills: [recipes.id, providers.id] });

  const cooked = await say("/receitas jantar de sexta");
  expect(cooked.responder).toBe("Revisor");
  expect(cooked.seen?.prompt).toContain('a skill \\"receitas\\" com /receitas: antes de começar');
  expect((await say("/skill:providers quais tenho")).seen?.prompt).toContain('a skill \\"providers\\" com /skill:providers: antes de começar');
});
