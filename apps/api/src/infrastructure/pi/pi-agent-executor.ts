import type { ModelProvider, ModelSelection } from "@repo/contracts";
import { z } from "zod";
import {
  type AgentExecutor, type AgentFailureCode, type AgentRunInput, type AgentRunResult, type AgentTraceEvent, type AgentUsage,
  emptyUsage,
} from "../../api-core/agents/agent-executor";
import { loadAgentSkill, profileAllows, type AgentProfile } from "../../api-core/agents/agent-profile";
import type { AgentSessionStore, SessionEntryData } from "../../api-core/agents/agent-session-store";
import { AgentRunState, type AgentTool, type ToolCatalog } from "../../api-core/agents/agent-tool";
import { InMemoryAgentToolLedger, toolCallKey, type AgentToolLedger } from "../../api-core/agents/agent-tool-ledger";
import { jobContext } from "../jobs/job-context";
import { RetryableJobError } from "../jobs/jobs.service";
import { PiModels, piProviderOf, resolveModel, type PiModelsDeps } from "./pi-model-runtime";
import type { PiAgentSession, PiFileEntries, PiSdk, PiSessionEvent, PiToolDefinition } from "./pi-sdk";

const LEASE_LOST_MESSAGE = "A posse do job venceu antes de agir";

/** O diretorio de trabalho que o pi mostra no prompt: neutro, porque nenhum agente aqui toca em disco. */
const AGENT_CWD = "/agent";

export interface PiAgentExecutorDeps {
  /** Onde a sessao mora: entradas `session` da tarefa dona da conversa. */
  sessions: AgentSessionStore;
  /** As ferramentas que o servidor conhece; o perfil escolhe dai. */
  catalog: ToolCatalog;
  /** O livro das chamadas de escrita: a repeticao de uma chamada que ja gravou devolve o resultado de antes. Padrao: em memoria. */
  ledger?: AgentToolLedger;
  /** `AGENT_OWNER_USER_ID`: so o dono tem as ferramentas `ownerOnly`; as outras pessoas nascem sem elas. */
  ownerUserId?: string;
  /** A chave de cada provedor. Sem a do provedor escolhido, a execucao falha como indisponivel. */
  keys: Partial<Record<ModelProvider, string>>;
  /**
   * O job em curso ainda e deste worker (lease valido, nao cancelado)? Conferido antes de cada ferramenta que escreve,
   * porque nem todas gravam por um lote que confere a posse na propria transacao (`create_scheduled_task`,
   * `set_conversation_project`...). Sem ele a conferencia nao existe; o composition root o liga sobre o banco da fila.
   */
  holdsJob?: () => Promise<boolean>;
  /** O texto de uma skill do perfil; padrao: o `SKILL.md` ao lado dos perfis. */
  skillText?: (skill: string) => string;
  loadSdk?: PiModelsDeps["loadSdk"];
  /** Quando o pi resume o comeco da conversa (tokens); padrao do pi. Os testes baixam para ver a compactacao. */
  compaction?: { reserveTokens: number; keepRecentTokens: number };
  /** Registra provedores a mais no runtime de modelos antes da primeira execucao: e por onde os testes entram. */
  configureRuntime?: PiModelsDeps["configureRuntime"];
}

/** O que o modelo recebe como esquema dos argumentos: o JSON Schema do zod da ferramenta. */
function parametersOf(tool: AgentTool): PiToolDefinition["parameters"] {
  const schema = z.toJSONSchema(tool.input, { target: "draft-7", io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema as unknown as PiToolDefinition["parameters"];
}

/** Os tokens e o custo do que a sessao gastou nas entradas dadas: so as mensagens do assistente tem uso. */
function usageOf(entries: readonly { type?: unknown; message?: unknown }[]): AgentUsage {
  const usage = emptyUsage();
  for (const entry of entries) {
    const message = entry.type === "message" ? (entry.message as { role?: string; usage?: Record<string, unknown> }) : undefined;
    if (message?.role !== "assistant") continue;
    usage.modelCalls += 1;
    const used = message.usage ?? {};
    const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
    usage.input += number(used.input);
    usage.output += number(used.output);
    usage.cacheRead += number(used.cacheRead);
    usage.cacheWrite += number(used.cacheWrite);
    usage.costUsd += number((used.cost as { total?: unknown } | undefined)?.total);
  }
  return usage;
}

/**
 * O executor de agente em cima do pi (spec #321, ADR 0038): o unico modulo que conhece o SDK. Cada execucao cria um
 * `AgentSession` novo, sem ferramentas do pi, so com as do perfil, e um `ResourceLoader` proprio (nada de descoberta em
 * disco); reconstroi a conversa das entradas `session` da tarefa e grava de volta o que o pi finaliza. Uma sessao por
 * conversa: cada turno traz o perfil e as ferramentas dele, com o historico inteiro.
 */
export class PiAgentExecutor implements AgentExecutor {
  private readonly ledger: AgentToolLedger;
  private readonly models: PiModels;

  constructor(private readonly deps: PiAgentExecutorDeps) {
    this.models = new PiModels(deps);
    this.ledger = deps.ledger ?? new InMemoryAgentToolLedger();
  }

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const { profile, task, owner } = input;
    const selection: ModelSelection = input.selection ?? profile.model;
    const failed = (code: AgentFailureCode, message: string): AgentRunResult => ({
      status: "failed", response: "", touched: [], usage: emptyUsage(), failure: { code, message },
    });
    if (input.signal?.aborted) return { status: "cancelled", response: "", touched: [], usage: emptyUsage() };

    const apiKey = this.deps.keys[selection.provider];
    if (!apiKey) return failed("unavailable", `O provedor ${selection.provider} não está ligado neste ambiente.`);

    const { sdk, runtime } = await this.models.get();
    await runtime.setRuntimeApiKey(piProviderOf(selection.provider), apiKey);
    const model = resolveModel(runtime, selection);
    if (!model) return failed("unavailable", `O modelo ${selection.model} não existe no provedor ${selection.provider}.`);

    const isOwner = profileAllows({ users: "owner" }, owner.userId, this.deps.ownerUserId);
    const tools = this.deps.catalog.select(profile.tools).filter((tool) => !tool.ownerOnly || isOwner);
    const stored = input.ephemeral ? [] : await this.deps.sessions.load(task.id);
    // Uma sessao por conversa: o que uma consulta de um turno anterior mostrou ainda vale como alvo neste.
    const state = new AgentRunState([...(input.knownIds ?? []), ...idsSeenIn(stored)]);
    const sessionManager = sdk.SessionManager.inMemory(AGENT_CWD, undefined, stored.length > 0 ? (stored as unknown as PiFileEntries) : undefined);
    const persisted = new Set<string>(stored.flatMap((entry) => (typeof entry.id === "string" ? [entry.id] : [])));

    // O job saiu das maos deste worker: a sessao para na hora e a execucao devolve o job a fila (outro worker o retoma).
    let leaseLost = false;
    let abortSession: () => void = () => {};
    const definitions = tools.map((tool) => this.toolDefinition(tool, {
      owner, task, state, model: { provider: selection.provider, model: selection.model }, signal: input.signal,
      onLeaseLost: () => {
        leaseLost = true;
        abortSession();
      },
    }));
    // Uma retomada: a chamada de ferramenta que o worker deixou sem resultado volta com a mesma chave, antes do prompt.
    if (input.resume) await this.settleOrphanCalls(sessionManager, stored, definitions);

    const { session } = await sdk.createAgentSession({
      cwd: AGENT_CWD,
      agentDir: AGENT_CWD,
      model,
      thinkingLevel: selection.effort,
      modelRuntime: runtime,
      resourceLoader: this.resourceLoader(sdk, profile),
      noTools: "all",
      tools: tools.map((tool) => tool.name),
      customTools: definitions,
      sessionManager,
      settingsManager: sdk.SettingsManager.inMemory({ compaction: { enabled: true, ...this.deps.compaction }, retry: { enabled: false } } as never),
    });

    abortSession = () => void session.abort();
    let ceiling: { code: AgentFailureCode; message: string } | undefined;
    let cancelled = false;
    let modelCalls = 0;
    const stop = (code: AgentFailureCode, message: string) => {
      ceiling ??= { code, message };
      void session.abort();
    };
    const trace = (event: AgentTraceEvent) => {
      try {
        input.onTrace?.(event);
      } catch {
        // O rastro e informativo: um ouvinte que falha nao derruba a execucao.
      }
    };

    // Cada entrada nova que o pi finaliza vai para o banco, em ordem; uma fila garante a ordem e um erro de gravacao sobe no fim.
    let writing: Promise<void> = Promise.resolve();
    let writeError: unknown;
    const flush = async () => {
      const header = sessionManager.getHeader();
      const entries = [...(header ? [header] : []), ...sessionManager.getEntries()] as unknown as SessionEntryData[];
      for (const entry of entries) {
        const id = typeof entry.id === "string" ? entry.id : undefined;
        if (!id || persisted.has(id)) continue;
        persisted.add(id);
        if (!input.ephemeral) await this.deps.sessions.append(task.id, entry);
      }
    };
    const scheduleFlush = () => {
      writing = writing.then(flush).catch((error: unknown) => {
        writeError ??= error;
      });
    };

    const unsubscribe = session.subscribe((event) => {
      this.onEvent(event, trace);
      if (event.type === "turn_start") {
        modelCalls += 1;
        if (modelCalls > profile.maxModelCalls) stop("model_calls", `Passou de ${profile.maxModelCalls} idas ao modelo.`);
      }
      if (event.type === "message_end" || event.type === "turn_end" || event.type === "agent_end") scheduleFlush();
      if (event.type === "turn_end" && usageOf(newEntries(sessionManager, stored)).costUsd > profile.maxCostUsd) {
        stop("cost", `Passou de US$ ${profile.maxCostUsd} de custo.`);
      }
    });
    const limitMs = input.timeoutMs ?? profile.timeoutMs;
    const timer = setTimeout(() => stop("timeout", `Passou de ${Math.round(limitMs / 1000)} s.`), limitMs);
    const onAbort = () => {
      cancelled = true;
      void session.abort();
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    let thrown: unknown;
    try {
      await session.prompt(input.prompt);
    } catch (error) {
      thrown = error;
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      unsubscribe();
      scheduleFlush();
      await writing;
    }
    const fresh = newEntries(sessionManager, stored);
    const response = cancelled || ceiling ? "" : lastAssistantText(session);
    session.dispose();
    if (writeError) throw writeError;
    if (leaseLost) throw new RetryableJobError(LEASE_LOST_MESSAGE);

    const usage = usageOf(fresh);
    const result = { response, touched: state.touched, sources: state.sources, usage };
    if (cancelled) return { ...result, status: "cancelled" };
    if (ceiling) return { ...result, response: "", status: "failed", failure: ceiling };
    const lastError = lastAssistantError(fresh);
    if (thrown || lastError) {
      const message = thrown instanceof Error ? thrown.message : lastError ?? String(thrown);
      return { ...result, response: "", status: "failed", failure: { code: "provider", message } };
    }
    return { ...result, status: "completed" };
  }

  /** Um `ResourceLoader` so com o que o perfil diz: nenhuma extensao, skill, prompt ou `AGENTS.md` do disco. */
  private resourceLoader(sdk: PiSdk, profile: AgentProfile): PiSessionOptionsLoader {
    const skillText = this.deps.skillText ?? ((skill: string) => loadAgentSkill(skill));
    const prompt = [profile.instructions, ...profile.skills.map(skillText)].join("\n\n");
    return {
      getExtensions: () => ({ extensions: [], errors: [], runtime: sdk.createExtensionRuntime() }),
      getSkills: () => ({ skills: [], diagnostics: [] }),
      getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }),
      getAgentsFiles: () => ({ agentsFiles: [] }),
      getSystemPrompt: () => prompt,
      getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => [],
      getAppendSystemPromptSources: () => [],
      extendResources: () => {},
      reload: async () => {},
    } as unknown as PiSessionOptionsLoader;
  }

  /** A ferramenta do catalogo como ferramenta da sessao do pi: o pi coage os tipos, entao o servidor valida de novo. */
  private toolDefinition(
    tool: AgentTool, context: { owner: AgentRunInput["owner"]; task: AgentRunInput["task"]; state: AgentRunState; model: { provider: ModelProvider; model: string }; signal?: AbortSignal; onLeaseLost: () => void },
  ): PiToolDefinition {
    return {
      name: tool.name,
      label: tool.name,
      description: tool.description,
      parameters: parametersOf(tool),
      execute: async (toolCallId: string, params: unknown, signal?: AbortSignal) => {
        const parsed = tool.input.safeParse(params);
        // Um erro da ferramenta volta ao agente como resultado de erro: ele le o motivo e chama de novo.
        if (!parsed.success) throw new Error(`Argumentos inválidos: ${z.prettifyError(parsed.error)}`);
        const { stepId } = context.task;
        const key = toolCallKey(stepId, toolCallId);
        const ledger = this.ledger;
        // A chamada de escrita que ja gravou (o worker morreu antes de a sessao guardar o resultado) devolve o de antes.
        const prior = tool.writes ? await ledger.find(stepId, key) : undefined;
        if (prior) {
          context.state.touch(prior.touched);
          for (const id of prior.ids) context.state.knownIds.add(id);
          return { content: [{ type: "text" as const, text: prior.text }], details: { ids: prior.ids } };
        }
        // Um lote gravado nao fecha o job: o agente grava varios por execucao e o job fecha quando o passo termina.
        const job = jobContext.getStore();
        // So quem ainda detem o job escreve: um worker que ficou parado alem do lease nao age junto com o que o substituiu.
        if (tool.writes && job && this.deps.holdsJob && !(await this.deps.holdsJob())) {
          context.onLeaseLost();
          throw new Error(LEASE_LOST_MESSAGE);
        }
        const run = () => tool.execute(parsed.data, {
          ...context, toolCallId, signal: signal ?? context.signal,
          idempotency: {
            key,
            record: (tx, recorded) => ledger.record(tx, stepId, key, {
              text: recorded.text, ids: recorded.ids ?? [], touched: recorded.touched ?? [],
            }),
          },
        });
        const result = await (job ? jobContext.run({ ...job, keepOpen: true }, run) : run());
        if (result.failed) throw new Error(result.text);
        // A ferramenta que nao gravou o resultado na propria transacao tem o dele gravado aqui, a parte.
        if (tool.writes && !result.recorded) {
          await ledger.record(undefined, stepId, key, { text: result.text, ids: result.ids ?? [], touched: result.touched ?? [] });
        }
        // O que a ferramenta mostrou ao agente vale como alvo de uma alteracao no resto da sessao.
        for (const id of result.ids ?? []) context.state.knownIds.add(id);
        return { content: [{ type: "text" as const, text: result.text }], details: { ids: result.ids ?? [] } };
      },
    } as unknown as PiToolDefinition;
  }

  /**
   * A retomada de uma sessao que parou no meio de uma chamada de ferramenta: a ultima resposta do assistente pediu
   * ferramentas e algum resultado nao chegou a ser guardado. O pi, sem o resultado, o trataria como "No result provided",
   * e o modelo poderia pedir a escrita de novo com outro id. Aqui a chamada roda de novo com o id original: a que ja
   * gravou devolve o resultado do livro, a que nao chegou a gravar grava agora. O resultado entra na sessao antes do prompt.
   */
  private async settleOrphanCalls(
    sessionManager: ReturnType<PiSdk["SessionManager"]["inMemory"]>, stored: readonly SessionEntryData[], definitions: readonly PiToolDefinition[],
  ): Promise<void> {
    const messages = stored.flatMap((entry) => (entry.type === "message" ? [entry.message as PiStoredMessage] : []));
    const last = messages.map((message, index) => ({ message, index })).filter(({ message }) => message.role === "assistant").at(-1);
    if (!last) return;
    const answered = new Set(messages.slice(last.index + 1).flatMap((message) => (message.role === "toolResult" && message.toolCallId ? [message.toolCallId] : [])));
    const calls = (last.message.content ?? []).filter((block) => block.type === "toolCall" && block.id && !answered.has(block.id));
    for (const call of calls) {
      const definition = definitions.find((candidate) => candidate.name === call.name);
      if (!definition) continue;
      let text: string;
      let details: unknown = { ids: [] };
      let isError = false;
      try {
        const result = await (definition as unknown as PiExecutable).execute(call.id as string, call.arguments, undefined);
        text = result.content.map((block) => block.text).join("");
        details = result.details;
      } catch (error) {
        text = error instanceof Error ? error.message : String(error);
        isError = true;
      }
      sessionManager.appendMessage({
        role: "toolResult", toolCallId: call.id as string, toolName: call.name as string,
        content: [{ type: "text", text }], details, isError, timestamp: Date.now(),
      } as never);
    }
  }

  private onEvent(event: PiSessionEvent, trace: (event: AgentTraceEvent) => void): void {
    switch (event.type) {
      case "tool_execution_start":
        trace({ type: "tool_start", callId: event.toolCallId, tool: event.toolName });
        break;
      case "tool_execution_end":
        trace({ type: "tool_end", callId: event.toolCallId, tool: event.toolName, failed: event.isError });
        break;
      case "compaction_start":
        trace({ type: "compaction" });
        break;
      case "message_end": {
        const message = event.message as { role?: string; content?: unknown };
        if (message.role !== "assistant" || !Array.isArray(message.content)) break;
        for (const block of message.content as { type?: string; thinking?: string }[]) {
          if (block.type === "thinking" && block.thinking) trace({ type: "thinking", text: block.thinking });
        }
        break;
      }
      default:
    }
  }
}

/** O que a sessao guardou de uma mensagem: so o que a retomada precisa. */
interface PiStoredMessage {
  role?: string;
  toolCallId?: string;
  content?: { type?: string; id?: string; name?: string; arguments?: unknown }[];
}

/** A ferramenta da sessao como a retomada a chama: com o id da chamada e os argumentos que o modelo deu. */
interface PiExecutable {
  execute(toolCallId: string, params: unknown, signal?: AbortSignal): Promise<{ content: { text: string }[]; details: unknown }>;
}

type PiSessionOptionsLoader = NonNullable<Parameters<PiSdk["createAgentSession"]>[0]>["resourceLoader"];

/** Os ids que as ferramentas mostraram ao agente em turnos anteriores: ficam nos `details` dos resultados da sessao. */
function idsSeenIn(stored: readonly SessionEntryData[]): string[] {
  return stored.flatMap((entry) => {
    const message = entry.type === "message" ? (entry.message as { role?: string; details?: { ids?: unknown } }) : undefined;
    const ids = message?.role === "toolResult" ? message.details?.ids : undefined;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  });
}

/** As entradas que esta execucao acrescentou: as que nao estavam gravadas quando ela comecou. */
function newEntries(sessionManager: { getEntries(): readonly unknown[] }, stored: readonly SessionEntryData[]) {
  const before = new Set(stored.flatMap((entry) => (typeof entry.id === "string" ? [entry.id] : [])));
  return (sessionManager.getEntries() as { id?: string; type?: unknown; message?: unknown }[]).filter((entry) => !(entry.id && before.has(entry.id)));
}

function lastAssistantText(session: PiAgentSession): string {
  return (session.getLastAssistantText() ?? "").trim();
}

/** O erro da ultima resposta do assistente, quando o provedor falhou sem lancar. */
function lastAssistantError(entries: readonly { type?: unknown; message?: unknown }[]): string | undefined {
  const last = entries.filter((entry) => entry.type === "message" && (entry.message as { role?: string }).role === "assistant").at(-1);
  const message = last?.message as { stopReason?: string; errorMessage?: string } | undefined;
  return message?.stopReason === "error" ? (message.errorMessage ?? "O provedor respondeu com erro.") : undefined;
}
