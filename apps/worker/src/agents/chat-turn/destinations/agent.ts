import { type AgentCapability, type HistoryEntry, historyBlock, isSmallWindow, type ModelChoice } from "@repo/agents";
import { runOriginPort } from "@repo/agents/store";
import type { AgentRole, RoutedAgent } from "@repo/contracts/agent-runs";
import { SqlitePersonSkillStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
import { GENERATIVE_UI_INSTRUCTIONS } from "@repo/generative-ui";
import { screenedCustomArtifacts } from "../../custom-artifact-capability/custom-artifact-capability";
import { createWriteApproval } from "../../external-writes/approval";
import { GENERAL_AGENT_INSTRUCTIONS } from "../../general-agent/general-agent";
import { type RunFeatures, runFeatures } from "../../general-agent/features/run-features";
import { acquireRoleBox, closeRoleBox, mountRole, type RoleBox } from "../../general-agent/role-run";
import { installedSkills } from "../../general-agent/skills/installed-skills";
import { ASK_USER_CAPABILITY, askedOwner } from "../ask-user/ask-user";
import { chatCapabilities } from "../capabilities";
import { calledCommand, commandNote } from "../called-command";
import type { Destination, TurnContext, TurnOutcome } from "../destination";
import { gmailCapabilities, usesGmail } from "../gmail";
import { streamAtEffort } from "../model/reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "../model/turn-log";
import { recordedComputer, recordedResponder } from "../route";
import { calendarLine, formatNow, isoNow, TIME_ZONE } from "../time";
import { type TurnRequest, turnRequest } from "../turn-request";

/** A frase de andamento do pedido que foi ao agente geral (o rotulo do passo `fallback` do pipeline antigo). */
export const AGENT_PROGRESS = "Analisando o pedido";

/** As instrucoes de um agente no chat: as dele e as das telas, que nao cabem numa janela pequena (ADR 0107). */
const withScreens = (instructions: string, contextWindow: number): string =>
  isSmallWindow(contextWindow) ? instructions : `${instructions}\n\n${GENERATIVE_UI_INSTRUCTIONS}`;

/** Os tipos de artefato da pessoa (ADR 0074), nos dois caminhos do agente, sob a conferencia de conteudo. */
function customTypeCapabilities(ctx: TurnContext): AgentCapability[] {
  const custom = ctx.domain.customArtifacts();
  return custom ? [screenedCustomArtifacts(custom, ctx)] : [];
}

/** A mensagem deste turno: a conversa anterior num bloco proprio (`context`) e, no outro, o agora, o pedido e o que o comando dele manda (`note`). */
function agentMessage(input: TurnRequest & { history: readonly HistoryEntry[]; now: Date; note?: string; contextWindow: number }): { context?: string; prompt: string } {
  const context = [historyBlock(input.history), input.results].filter((part) => part !== undefined).join("\n\n");
  return {
    ...(context ? { context } : {}),
    prompt: `Now: ${formatNow(input.now)} (${isoNow(input.now)}), time zone ${TIME_ZONE}.${isSmallWindow(input.contextWindow) ? `\n${calendarLine(input.now)}` : ""}\n\n${input.text}${input.note ? `\n\n${input.note}` : ""}`,
  };
}

/** O que o turno com papel ja resolveu antes de montar o papel: o modelo da pessoa e o computador. */
interface RoleTurn {
  choice: ModelChoice | undefined;
  resolved: Awaited<ReturnType<TurnContext["model"]["resolve"]>>;
  requested: AgentRole;
  /** O agente da pessoa que o Roteador escolheu; sem ele, responde a Conversa. */
  agent: RoutedAgent | undefined;
  /** O que a pessoa deixou esse agente usar (ADR 0096). */
  features: RunFeatures;
  box: RoleBox | undefined;
}

/**
 * O agente da pessoa cujo modelo e o Claude (local): quem faz o turno e o do provedor dele, com o laco e as ferramentas do
 * proprio `claude` da maquina do dono (o papel do agente nao as limita). O `claude` recebe um texto so, entao a conversa
 * anterior vai nele, no bloco emoldurado de sempre, antes do pedido (ADR 0080).
 */
async function runLocalClaude(ctx: TurnContext, agent: RoutedAgent, choice: ModelChoice): Promise<TurnOutcome> {
  await ctx.updates.write("progress", { text: AGENT_PROGRESS });
  const history = await ctx.history();
  const request = await turnRequest(ctx);
  const prompt = [historyBlock(history), request.results, request.text].filter((part) => part !== undefined).join("\n\n");
  return ctx.providers.require("claude_code").run(ctx, { choice, prompt, history, agent: { name: agent.name, how: agent.how } });
}

/**
 * O agente com papel, no proprio worker (ADR 0050, opcao B), para a conversa que nao usa o Gmail: o Roteador escolheu quem
 * responde e com que acesso (`recordedResponder`, ADR 0075) e `mountRole` monta o que o papel usa (capabilities na ordem fixa, MCPs externos, skills, codemode, o
 * `ask_user` do turno e as tools do app pelo MCP, ADR 0053). O laco e o `runAgent` do worker, que grava a transcricao, as
 * atualizacoes, a compactacao e a retomada; o `usage` das rodadas e das compactacoes vai ao `createTurnUsageRecorder`.
 */
async function runRole(ctx: TurnContext): Promise<TurnOutcome> {
  const { role, agent } = await recordedResponder(ctx);
  if (agent?.model?.provider === "claude_code") return runLocalClaude(ctx, agent, agent.model);
  const { choice } = ctx.model;
  const features = runFeatures(role, agent);
  const requested = features.role;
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
    return await runMountedRole(ctx, { choice, resolved, requested, agent, features, box });
  } catch (error) {
    // Cobre o que falhou antes de o papel montar; depois disso `finish` ja encerrou o uso.
    await closeRoleBox(box, error, ctx.signal);
    throw error;
  }
}

function writeApproval(ctx: TurnContext) {
  const requests = new SqliteWriteRequestStore(ctx.domain.database);
  return createWriteApproval({
    requests,
    run: ctx.run,
    origin: () => runOriginPort(ctx.store.runs, ctx.run.id, ctx.run.userId).current(),
    // A que ficou sem pedido deixa de aguardar, a menos que tambem tenha perguntado.
    moved: async (runId) => {
      if ((await requests.list(ctx.run.userId, { runId })).length > 0) return;
      const run = await ctx.store.runs.get(runId, ctx.run.userId);
      if (run && !askedOwner(run)) await ctx.store.closeAwaiting(runId, ctx.run.userId);
    },
  });
}

async function runMountedRole(ctx: TurnContext, turn: RoleTurn): Promise<TurnOutcome> {
  const { choice, resolved, requested, agent, features, box } = turn;
  // O raciocinio no esforco escolhido, como no modo modelo: o rastro mostra o que o modelo pensou (entradas "Pensou").
  const streamFn = await streamAtEffort(resolved);
  const history = await ctx.history(resolved.model.contextWindow);
  const usageRecorder = choice ? createTurnUsageRecorder(ctx, choice, resolved.model) : undefined;
  if (choice) await recordAnsweredBy(ctx, choice);
  const called = await calledCommand(ctx);

  // As capabilities do turno (agendar, as ferramentas da conversa, `ask_user`): o `ask_user` e do papel, o resto entra depois dele,
  // a menos que o MCP do app ja tenha a tool de mesmo nome (`mountRole` tira a repetida).
  const chat = chatCapabilities(ctx);
  const mounted = await mountRole({
    environment: ctx.generalAgent,
    requested,
    ...(agent ? { agent } : {}),
    features,
    ...(agent?.skills ? { installedSkills: installedSkills(await new SqlitePersonSkillStore(ctx.domain.database).read(ctx.run.userId, agent.skills)) } : {}),
    ...(box ? { box } : {}),
    // So o turno de uma conversa tem para quem perguntar: sem conversa a capability nao existe e o papel segue sem ela.
    askUser: chat.find((capability) => capability.name === ASK_USER_CAPABILITY),
    // A escrita que pergunta vira pedido (ADR 0095): na conversa o turno acaba nele; sem conversa a execucao segue.
    askForApproval: writeApproval(ctx),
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
        // Numa janela pequena elas ficam de fora: o modelo responde em texto.
        instructions: withScreens(mounted.setup.instructions ?? "", resolved.model.contextWindow),
        ...agentMessage({ ...(await turnRequest(ctx)), history, now: ctx.run.createdAt, contextWindow: resolved.model.contextWindow, ...(called ? { note: commandNote(called, mounted) } : {}) }),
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
  // A conversa com o Gmail segue o caminho de antes dos papeis: dominio e Gmail no worker, sem o MCP do app. Nenhum papel e montado
  // e nao ha web, busca nem sub-agente: o conteudo de um e-mail nao pode escolher um endereco que o turno abra.
  if (!(await usesGmail(ctx))) return runRole(ctx);
  await ctx.updates.write("progress", { text: AGENT_PROGRESS });
  const { choice } = ctx.model;
  const resolved = await ctx.model.resolve();
  // O raciocinio no esforco escolhido, como no modo modelo: o rastro mostra o que o modelo pensou (entradas "Pensou").
  const streamFn = await streamAtEffort(resolved);

  // O que a capability de dominio devolve (notas, artefatos, paginas salvas) pode ter vindo de terceiros: tambem e conferido.
  const domain = ctx.guardInternet(ctx.domain.capability(), "app");

  const history = await ctx.history(resolved.model.contextWindow);
  // O Gmail traz conteudo de fora: passa pela conferencia de conteudo antes do modelo.
  const extras = [...customTypeCapabilities(ctx), ...chatCapabilities(ctx), ...(await gmailCapabilities(ctx)).map((capability) => ctx.guardInternet(capability, "gmail"))];
  const usageRecorder = choice ? createTurnUsageRecorder(ctx, choice, resolved.model) : undefined;
  if (choice) await recordAnsweredBy(ctx, choice);

  try {
    const result = await ctx.runAgent({
      model: resolved.model,
      streamFn,
      // Prompt de sistema fixo para manter o cache de prompt valido entre rodadas e turnos.
      instructions: withScreens(GENERAL_AGENT_INSTRUCTIONS, resolved.model.contextWindow),
      capabilities: [domain, ...extras],
      active: [domain.name, ...extras.map((capability) => capability.name)],
      ...agentMessage({ ...(await turnRequest(ctx)), history, now: ctx.run.createdAt, contextWindow: resolved.model.contextWindow }),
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
 * `fallback:` e o Roteador fora do ar. A conversa que nao usa o Gmail roda com o acesso de quem o Roteador escolheu (`recordedResponder`, ADR
 * 0075: `organizador`, `researcher` ou `coder`): `mountRole` monta as capabilities dele (as tools do app pelo MCP, MCPs externos,
 * skills, codemode e, so no `coder`, o workspace no box) e o laco e o `runAgent` do worker. A conversa com o Gmail segue o caminho
 * de antes dos papeis (capability de dominio e o Gmail, sem web, ADR 0049). Os dois leem a conversa anterior, e o texto
 * final e o resultado do turno.
 */
export const agentDestination: Destination = { name: "agent", run };
