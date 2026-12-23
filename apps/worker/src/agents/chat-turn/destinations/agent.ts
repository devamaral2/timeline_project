import { lookup } from "node:dns/promises";
import { type AgentCapability, createNodeHttpPort, createWebAccessCapability, type ModelChoice } from "@repo/agents";
import type { AgentRole, RoutedAgent } from "@repo/contracts/agent-runs";
import { GENERATIVE_UI_INSTRUCTIONS } from "@repo/generative-ui";
import { screenedCustomArtifacts } from "../../custom-artifact-capability/custom-artifact-capability";
import { GENERAL_AGENT_INSTRUCTIONS } from "../../general-agent/general-agent";
import { acquireRoleBox, closeRoleBox, mountRole, type RoleBox } from "../../general-agent/role-run";
import { ASK_USER_CAPABILITY } from "../ask-user/ask-user";
import { chatCapabilities } from "../capabilities";
import { promptOf } from "../commands";
import type { Destination, HistoryEntry, TurnContext, TurnOutcome } from "../destination";
import { gmailCapabilities, usesGmail } from "../gmail";
import { streamAtEffort } from "../model/reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "../model/turn-log";
import { recordedComputer, recordedResponder } from "../route";
import { formatNow, isoNow, TIME_ZONE } from "../time";

/** A frase de andamento do pedido que foi ao agente geral (o rotulo do passo `fallback` do pipeline antigo). */
export const AGENT_PROGRESS = "Analisando o pedido";

/** O prompt do agente geral no chat: o dele e o das telas. A tarefa agendada usa so o primeiro (o resultado dela e lido em texto). */
const CHAT_AGENT_INSTRUCTIONS = `${GENERAL_AGENT_INSTRUCTIONS}\n\n${GENERATIVE_UI_INSTRUCTIONS}`;

/** Os tipos de artefato da pessoa (ADR 0074), nos dois caminhos do agente, sob a conferencia de conteudo. */
function customTypeCapabilities(ctx: TurnContext): AgentCapability[] {
  const custom = ctx.domain.customArtifacts();
  return custom ? [screenedCustomArtifacts(custom, ctx)] : [];
}

/** As trocas anteriores da conversa como texto da mensagem: so o texto, da mais antiga a mais nova (para preservar cache do sistema). */
export function historyBlock(history: readonly HistoryEntry[]): string | undefined {
  if (history.length === 0) return undefined;
  const lines = history.map((entry) => `${entry.role === "user" ? "User" : "Assistant"}: ${entry.text}`);
  return ["# Conversa anterior", "Estas sao as trocas anteriores desta conversa (so o texto). A mensagem do usuario agora e a ultima, a que voce deve responder.", "", ...lines].join("\n");
}

function agentMessage(input: { text: string; history: readonly HistoryEntry[]; now: Date }): string {
  return [
    historyBlock(input.history),
    `Now: ${formatNow(input.now)} (${isoNow(input.now)}), time zone ${TIME_ZONE}.`,
    "",
    input.text,
  ]
    .filter((part): part is string => part !== undefined)
    .join("\n\n");
}

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/** O que o turno com papel ja resolveu antes de montar o papel: o modelo da pessoa e o computador. */
interface RoleTurn {
  choice: ModelChoice | undefined;
  resolved: Awaited<ReturnType<TurnContext["model"]["resolve"]>>;
  requested: AgentRole;
  /** O agente da pessoa que o Roteador escolheu; sem ele, responde a Conversa. */
  agent: RoutedAgent | undefined;
  box: RoleBox | undefined;
}

/**
 * O agente da pessoa cujo modelo e o Claude (local): quem faz o turno e o do provedor dele, com o laco e as ferramentas do
 * proprio `claude` da maquina do dono (o papel do agente nao as limita). A conversa anterior vai no texto, como nos outros
 * agentes.
 */
async function runLocalClaude(ctx: TurnContext, agent: RoutedAgent, choice: ModelChoice): Promise<TurnOutcome> {
  await ctx.updates.write("progress", { text: AGENT_PROGRESS });
  const history = await ctx.history();
  const prompt = [historyBlock(history), promptOf(ctx.turn.text)].filter((part) => part !== undefined).join("\n\n");
  return ctx.providers.require("claude_code").run(ctx, { choice, prompt, history, agent: { name: agent.name, how: agent.how } });
}

/**
 * O agente com papel, no proprio worker (ADR 0050, opcao B), para a conversa que nao usa o Gmail: o Roteador escolheu quem
 * responde e com que acesso (`recordedResponder`, ADR 0075) e `mountRole` monta o que o papel usa (capabilities na ordem fixa, MCPs externos, skills, codemode, o
 * `ask_user` do turno e as tools do app pelo MCP, ADR 0053). O laco e o `runAgent` do worker, que grava a transcricao, as
 * atualizacoes, a compactacao e a retomada; o `usage` das rodadas e das compactacoes vai ao `createTurnUsageRecorder`.
 */
async function runRole(ctx: TurnContext): Promise<TurnOutcome> {
  const { role: requested, agent } = await recordedResponder(ctx);
  if (agent?.model?.provider === "claude_code") return runLocalClaude(ctx, agent, agent.model);
  const { choice } = ctx.model;
  // Antes de ligar o computador: sem modelo (sem chave, aposentado) o turno falha sem acorda-lo.
  const resolved = await ctx.model.resolve();
  const previousComputer = requested === "coder" ? await recordedComputer(ctx) : undefined;
  // O computador vem antes de qualquer escrita do turno: esperando vaga, a execucao volta a fila sem deixar rastro repetido.
  const box = await acquireRoleBox({
    environment: ctx.generalAgent,
    requested,
    run: ctx.run,
    signal: ctx.signal,
    recordComputer: (update) => ctx.updates.write("computer.state", update),
    ...(previousComputer ? { previousComputer } : {}),
  });
  try {
    await ctx.updates.write("progress", { text: AGENT_PROGRESS });
    return await runMountedRole(ctx, { choice, resolved, requested, agent, box });
  } catch (error) {
    // Cobre o que falhou antes de o papel montar; depois disso `finish` ja encerrou o uso.
    await closeRoleBox(box, error, ctx.signal);
    throw error;
  }
}

async function runMountedRole(ctx: TurnContext, turn: RoleTurn): Promise<TurnOutcome> {
  const { choice, resolved, requested, agent, box } = turn;
  // O raciocinio no esforco escolhido, como no modo modelo: o rastro mostra o que o modelo pensou (entradas "Pensou").
  const streamFn = await streamAtEffort(resolved);
  const history = await ctx.history();
  const usageRecorder = choice ? createTurnUsageRecorder(ctx, choice, resolved.model) : undefined;
  if (choice) await recordAnsweredBy(ctx, choice);

  // As capabilities do turno (agendar, as ferramentas da conversa, `ask_user`): o `ask_user` e do papel, o resto entra depois dele,
  // a menos que o MCP do app ja tenha a tool de mesmo nome (`mountRole` tira a repetida).
  const chat = chatCapabilities(ctx);
  const mounted = await mountRole({
    environment: ctx.generalAgent,
    requested,
    ...(agent ? { agent } : {}),
    ...(box ? { box } : {}),
    // So o turno de uma conversa tem para quem perguntar: sem conversa a capability nao existe e o papel segue sem ela.
    askUser: chat.find((capability) => capability.name === ASK_USER_CAPABILITY),
    extras: [...customTypeCapabilities(ctx), ...chat.filter((capability) => capability.name !== ASK_USER_CAPABILITY)],
    model: { model: resolved.model, streamFn },
    helper: ctx.helper,
    run: ctx.run,
    keys: ctx.keys,
    signal: ctx.signal,
    // O que vem de fora (a web, os MCPs externos e o que o box le e devolve) passa pela conferencia de conteudo antes do modelo.
    guardInternet: ctx.guardInternet,
    screenContent: ctx.screenContent,
    record: (update) => {
      const { type, ...data } = update;
      return ctx.updates.write(type, data as never);
    },
    // O nome sai do `app.db` na leitura (como no `domain-capability`): o log guarda so o que o contrato da atualizacao diz.
    recordTouched: (entities) =>
      ctx.updates.recordTouched({ runId: ctx.run.id, toolCallId: "", entities: entities.map(({ name: _name, ...entity }) => entity) }),
  });
  // Como a execucao acabou, para o box: o cancelamento do dono mata o comando, o desligamento do worker e a perda do lease nao tocam
  // nele, e qualquer outro fim libera o workspace (`mounted.finish`).
  let ended: unknown;
  try {
    const result = await ctx.runAgent(
      {
        ...mounted.setup,
        // As telas sao so do turno de conversa, logo depois do papel: posicao fixa, para o cache de prompt.
        instructions: `${mounted.setup.instructions}\n\n${GENERATIVE_UI_INSTRUCTIONS}`,
        prompt: agentMessage({ text: promptOf(ctx.turn.text), history, now: ctx.run.createdAt }),
        sessionId: ctx.run.conversationId ?? ctx.run.id,
        ...(usageRecorder ? { onAssistantMessage: usageRecorder.onAssistantMessage, onCompactionUsage: usageRecorder.onCompactionUsage } : {}),
      },
      // A recusa da pessoa pelo auth (ADR 0061) encerra o laco com o motivo dela.
      { signal: mounted.refused },
    );
    await usageRecorder?.flush();
    return { text: result.text };
  } catch (error) {
    ended = error;
    await usageRecorder?.flush().catch(() => undefined);
    throw error;
  } finally {
    // O laco ja fecha as capabilities ativas ao fim; isto cobre o que ficou aberto se ele nem chegou a rodar.
    await mounted.dispose();
    await mounted.finish(ended);
  }
}

async function run(ctx: TurnContext): Promise<TurnOutcome> {
  // A conversa com o Gmail segue o caminho de antes dos papeis: dominio e Gmail no worker, sem o MCP do app.
  if (!(await usesGmail(ctx))) return runRole(ctx);
  await ctx.updates.write("progress", { text: AGENT_PROGRESS });
  const { choice } = ctx.model;
  const resolved = await ctx.model.resolve();
  // O raciocinio no esforco escolhido, como no modo modelo: o rastro mostra o que o modelo pensou (entradas "Pensou").
  const streamFn = await streamAtEffort(resolved);

  // O que a capability de dominio devolve (notas, artefatos, paginas salvas) pode ter vindo de terceiros: tambem e conferido.
  const domain = ctx.guardInternet(ctx.domain.capability(), "app");
  // A web e o Gmail trazem conteudo de fora: passam pela conferencia de conteudo antes do modelo, tambem o que o sub-agente le.
  const web = ctx.guardInternet(createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses }), "web");
  // O sub-agente delega pesquisa na web; nao escreve no dominio (so o agente do turno escreve).
  const subAgent = ctx.helper.capability({ model: resolved.model, streamFn }, [web]);

  const history = await ctx.history();
  const extras = [...customTypeCapabilities(ctx), ...chatCapabilities(ctx), ...(await gmailCapabilities(ctx)).map((capability) => ctx.guardInternet(capability, "gmail"))];
  const usageRecorder = choice ? createTurnUsageRecorder(ctx, choice, resolved.model) : undefined;
  if (choice) await recordAnsweredBy(ctx, choice);

  try {
    const result = await ctx.runAgent({
      model: resolved.model,
      streamFn,
      // Prompt de sistema fixo para manter o cache de prompt valido entre rodadas e turnos.
      instructions: CHAT_AGENT_INSTRUCTIONS,
      capabilities: [domain, web, subAgent, ...extras],
      active: [domain.name, web.name, subAgent.name, ...extras.map((capability) => capability.name)],
      prompt: agentMessage({ text: promptOf(ctx.turn.text), history, now: ctx.run.createdAt }),
      sessionId: ctx.run.conversationId ?? ctx.run.id,
      ...(usageRecorder ? { onAssistantMessage: usageRecorder.onAssistantMessage, onCompactionUsage: usageRecorder.onCompactionUsage } : {}),
    });
    await usageRecorder?.flush();
    return { text: result.text };
  } catch (error) {
    await usageRecorder?.flush().catch(() => undefined);
    throw error;
  }
}

/**
 * O agente geral como destino do turno: a tarefa que nenhuma rota fixa (consulta, escrita, configuracao) pegou, o pedido
 * `fallback:` e a roteadora fora do ar. A conversa que nao usa o Gmail roda com o acesso de quem o Roteador escolheu (`recordedResponder`, ADR
 * 0075: `organizador`, `researcher` ou `coder`): `mountRole` monta as capabilities dele (as tools do app pelo MCP, MCPs externos,
 * skills, codemode e, so no `coder`, o workspace no box) e o laco e o `runAgent` do worker. A conversa com o Gmail segue o caminho
 * de antes dos papeis (capability de dominio, `web-access`, `sub-agent` e o Gmail). Os dois leem a conversa anterior, e o texto
 * final e o resultado do turno.
 */
export const agentDestination: Destination = { name: "agent", run };
