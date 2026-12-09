import type { ModelProvider, ModelSelection } from "@repo/contracts";
import { z } from "zod";
import {
  type AgentExecutor, type AgentFailureCode, type AgentRunInput, type AgentRunResult, type AgentTraceEvent, type AgentUsage,
  emptyUsage,
} from "../../api-core/agents/agent-executor";
import { loadAgentSkill, profileAllows, type AgentProfile } from "../../api-core/agents/agent-profile";
import type { AgentSessionStore, SessionEntryData } from "../../api-core/agents/agent-session-store";
import { AgentRunState, type AgentTool, type ToolCatalog } from "../../api-core/agents/agent-tool";
import { jobContext } from "../jobs/job-context";
import {
  loadPiSdk, type PiAgentSession, type PiFileEntries, type PiModel, type PiModelRuntime, type PiSdk, type PiSessionEvent,
  type PiToolDefinition,
} from "./pi-sdk";

/** O diretorio de trabalho que o pi mostra no prompt: neutro, porque nenhum agente aqui toca em disco. */
const AGENT_CWD = "/agent";

export interface PiAgentExecutorDeps {
  /** Onde a sessao mora: entradas `session` da tarefa dona da conversa. */
  sessions: AgentSessionStore;
  /** As ferramentas que o servidor conhece; o perfil escolhe dai. */
  catalog: ToolCatalog;
  /** `AGENT_OWNER_USER_ID`: so o dono tem as ferramentas `ownerOnly`; as outras pessoas nascem sem elas. */
  ownerUserId?: string;
  /** A chave de cada provedor. Sem a do provedor escolhido, a execucao falha como indisponivel. */
  keys: Partial<Record<ModelProvider, string>>;
  /** O texto de uma skill do perfil; padrao: o `SKILL.md` ao lado dos perfis. */
  skillText?: (skill: string) => string;
  /** Quando o pi resume o comeco da conversa (tokens); padrao do pi. Os testes baixam para ver a compactacao. */
  compaction?: { reserveTokens: number; keepRecentTokens: number };
  loadSdk?: () => Promise<PiSdk>;
  /** Registra provedores a mais no runtime de modelos antes da primeira execucao: e por onde os testes entram. */
  configureRuntime?: (runtime: PiModelRuntime, sdk: PiSdk) => void | Promise<void>;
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
  private runtime: Promise<{ sdk: PiSdk; runtime: PiModelRuntime }> | undefined;

  constructor(private readonly deps: PiAgentExecutorDeps) {}

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const { profile, task, owner } = input;
    const selection: ModelSelection = input.selection ?? profile.model;
    const failed = (code: AgentFailureCode, message: string): AgentRunResult => ({
      status: "failed", response: "", touched: [], usage: emptyUsage(), failure: { code, message },
    });
    if (input.signal?.aborted) return { status: "cancelled", response: "", touched: [], usage: emptyUsage() };

    const apiKey = this.deps.keys[selection.provider];
    if (!apiKey) return failed("unavailable", `O provedor ${selection.provider} não está ligado neste ambiente.`);

    const { sdk, runtime } = await this.modelRuntime();
    await runtime.setRuntimeApiKey(selection.provider, apiKey);
    const model = resolveModel(runtime, selection);
    if (!model) return failed("unavailable", `O modelo ${selection.model} não existe no provedor ${selection.provider}.`);

    const isOwner = profileAllows({ users: "owner" }, owner.userId, this.deps.ownerUserId);
    const tools = this.deps.catalog.select(profile.tools).filter((tool) => !tool.ownerOnly || isOwner);
    const stored = input.ephemeral ? [] : await this.deps.sessions.load(task.id);
    // Uma sessao por conversa: o que uma consulta de um turno anterior mostrou ainda vale como alvo neste.
    const state = new AgentRunState([...(input.knownIds ?? []), ...idsSeenIn(stored)]);
    const sessionManager = sdk.SessionManager.inMemory(AGENT_CWD, undefined, stored.length > 0 ? (stored as unknown as PiFileEntries) : undefined);
    const persisted = new Set<string>(stored.flatMap((entry) => (typeof entry.id === "string" ? [entry.id] : [])));

    const { session } = await sdk.createAgentSession({
      cwd: AGENT_CWD,
      agentDir: AGENT_CWD,
      model,
      thinkingLevel: selection.effort,
      modelRuntime: runtime,
      resourceLoader: this.resourceLoader(sdk, profile),
      noTools: "all",
      tools: tools.map((tool) => tool.name),
      customTools: tools.map((tool) => this.toolDefinition(tool, {
        owner, task, state, model: { provider: selection.provider, model: selection.model }, signal: input.signal,
      })),
      sessionManager,
      settingsManager: sdk.SettingsManager.inMemory({ compaction: { enabled: true, ...this.deps.compaction }, retry: { enabled: false } } as never),
    });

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
    const timer = setTimeout(() => stop("timeout", `Passou de ${Math.round(profile.timeoutMs / 1000)} s.`), profile.timeoutMs);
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

  private modelRuntime(): Promise<{ sdk: PiSdk; runtime: PiModelRuntime }> {
    this.runtime ??= (async () => {
      const sdk = await (this.deps.loadSdk ?? loadPiSdk)();
      const runtime = await sdk.ModelRuntime.create({
        credentials: new sdk.ai.InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false,
      } as never);
      await this.deps.configureRuntime?.(runtime, sdk);
      return { sdk, runtime };
    })().catch((error: unknown) => {
      this.runtime = undefined;
      throw error;
    });
    return this.runtime;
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
    tool: AgentTool, context: { owner: AgentRunInput["owner"]; task: AgentRunInput["task"]; state: AgentRunState; model: { provider: ModelProvider; model: string }; signal?: AbortSignal },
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
        // Um lote gravado nao fecha o job: o agente grava varios por execucao e o job fecha quando o passo termina.
        const job = jobContext.getStore();
        const run = () => tool.execute(parsed.data, { ...context, toolCallId, signal: signal ?? context.signal });
        const result = await (job ? jobContext.run({ ...job, keepOpen: true }, run) : run());
        if (result.failed) throw new Error(result.text);
        // O que a ferramenta mostrou ao agente vale como alvo de uma alteracao no resto da sessao.
        for (const id of result.ids ?? []) context.state.knownIds.add(id);
        return { content: [{ type: "text" as const, text: result.text }], details: { ids: result.ids ?? [] } };
      },
    } as unknown as PiToolDefinition;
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

type PiSessionOptionsLoader = NonNullable<Parameters<PiSdk["createAgentSession"]>[0]>["resourceLoader"];

/** Os ids que as ferramentas mostraram ao agente em turnos anteriores: ficam nos `details` dos resultados da sessao. */
function idsSeenIn(stored: readonly SessionEntryData[]): string[] {
  return stored.flatMap((entry) => {
    const message = entry.type === "message" ? (entry.message as { role?: string; details?: { ids?: unknown } }) : undefined;
    const ids = message?.role === "toolResult" ? message.details?.ids : undefined;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  });
}

/** O modelo pedido; um id fora do catalogo do pi (modelo novo do provedor) usa os parametros de outro modelo do mesmo provedor. */
function resolveModel(runtime: PiModelRuntime, selection: ModelSelection): PiModel | undefined {
  const known = runtime.getModel(selection.provider, selection.model);
  if (known) return known;
  const template = runtime.getModels(selection.provider)[0];
  return template ? ({ ...template, id: selection.model, name: selection.model } as PiModel) : undefined;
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
