import { randomUUID } from "node:crypto";
import { type AgentTraceDto, type AgentTraceField, effectiveEffort, type ModelEffort, type ModelSelection } from "@repo/contracts";
import { Logger } from "@repo/runtime";
import { type ClaudeCodeEnv, DEFAULT_CLAUDE_EXECUTABLE, claudeChildEnv, claudeCodeCwd, claudeCodeEnvFrom } from "./claude-code-env";
import { agendaToolLabel } from "./claude-code-labels";
import { type ClaudeCodeUsage, ClaudeCodeTrace, emptyUsage } from "./claude-code-trace";
import { CLAUDE_CODE_DEFAULT_MODEL, claudeCodeProbe, type ClaudeCodeModel, type ClaudeCodeStatusSource } from "./claude-code-probe";
import { loadClaudeAgentSdk, type ClaudeAgentSdk, type ClaudeMessage, type ClaudeQueryOptions } from "./claude-code-sdk";

/** Recusa, configuracao ou falha do `claude`: o turno nao deu certo e a mensagem diz por que, em portugues, para a pessoa. */
export class ClaudeCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeCodeError";
  }
}

/** O que o turno devolve: a resposta, o rastro pronto para o chat e, estruturados, o modelo e o consumo. */
export interface ClaudeCodeReply {
  text: string;
  trace: AgentTraceDto;
  /** O modelo que respondeu, como o `claude` o diz. */
  model?: string;
  usage: ClaudeCodeUsage;
  /** O custo estimado que o Claude Code calcula (nao e cobranca: o uso entra no limite da assinatura). */
  costUsd: number;
}

/** Uma ferramenta que o Claude Code chamou na conversa principal (as dos subagentes ficam fora). */
export interface ClaudeToolCall {
  id: string;
  /** `Bash`, `Read`, `mcp__braid__create_task`... */
  name: string;
  /** O nome que o chat mostra. */
  label: string;
  input: unknown;
}

export interface ClaudeToolResult extends Omit<ClaudeToolCall, "input"> {
  isError: boolean;
}

/** Uma mensagem do assistente na conversa principal: o texto e as ferramentas que ele chamou nela. */
export interface ClaudeAssistantMessage {
  text: string;
  toolCalls: Pick<ClaudeToolCall, "id" | "name">[];
}

/**
 * Quem acompanha o turno em dados, nao em rastro formatado: o worker grava cada passo no log da execucao. Cada metodo e
 * esperado antes de o turno seguir, entao uma recusa de quem observa (o lease perdido, por exemplo) para o turno.
 */
export interface ClaudeCodeObserver {
  /**
   * Antes de cada ferramenta rodar, tambem as dos subagentes (gancho `PreToolUse`). Se falhar, a ferramenta e negada e o
   * turno termina com o erro.
   */
  toolStarting?(name: string): void | Promise<void>;
  assistantMessage?(message: ClaudeAssistantMessage): void | Promise<void>;
  toolStarted?(call: ClaudeToolCall): void | Promise<void>;
  toolFinished?(result: ClaudeToolResult): void | Promise<void>;
}

export interface ClaudeCodeTurnInput {
  selection: ModelSelection;
  /** A mensagem como a pessoa escreveu: um `/comando` no comeco chega ao Claude Code como comando. */
  text: string;
  /** O que o servidor sabe e o Claude nao: agora, o fuso, o id da conversa. Vai no fim do prompt de sistema. */
  context: string;
  /** A sessao do Claude Code desta conversa, dos turnos anteriores; ausente no primeiro. */
  resume?: string;
  signal: AbortSignal;
  onTrace?(trace: AgentTraceDto): void;
  observer?: ClaudeCodeObserver;
  /** Chamado assim que o Claude Code diz o id da sessao, para o turno seguinte a retomar. */
  onSession?(sessionId: string): Promise<void>;
}

/** O turno pelo Claude Code da assinatura (ADR 0037). */
export interface ClaudeCodeChat {
  /** O dono desta maquina: o `claude` roda com as permissoes dele, entao so os pedidos dele chegam aqui. */
  readonly owner: string;
  chat(input: ClaudeCodeTurnInput): Promise<ClaudeCodeReply>;
}

export interface ClaudeCodeAgentConfig {
  /** O usuario dono desta maquina, o que o auth devolve para a chave de acesso dela (`claudeCodeOwner`). */
  owner: string;
  /** O prompt do app que vai depois do prompt do proprio Claude Code (voz, agenda). */
  system: string;
  /** O MCP da agenda, que o Claude Code usa como servidor `braid`; ausente, ele nao ve a agenda. */
  agenda?: { url: string; token: string };
  /** Teto do turno inteiro: o Claude Code trabalha por muito mais tempo que uma resposta do modo modelo. */
  timeoutMs?: number;
  env?: () => ClaudeCodeEnv;
  sdk?: () => Promise<ClaudeAgentSdk>;
  status?: ClaudeCodeStatusSource;
}

/** Um turno de codigo pode rodar testes e builds: meia hora antes de desistir. */
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const PROVIDER_NAME = "Claude Code (assinatura)";
const EFFORT_NAMES: Record<ModelEffort, string> = {
  none: "Nenhum", minimal: "Mínimo", low: "Baixo", medium: "Médio", high: "Alto", xhigh: "Alto extra", max: "Máximo",
};

/** O nivel que vai ao `claude`: o efetivo neste modelo. `none` e `minimal` nao existem la, e um modelo sem esforco nao recebe. */
function effortSent(selection: ModelSelection, model: ClaudeCodeModel | undefined) {
  if (model && model.efforts.length === 0) return undefined;
  const effort = effectiveEffort(selection.effort, model?.efforts ?? []);
  return effort === "none" || effort === "minimal" ? undefined : effort;
}
/** O nome do servidor MCP da agenda: as ferramentas dele chegam ao `claude` como `mcp__braid__<nome>`. */
export const AGENDA_SERVER = "braid";

/** O que muda para o Claude Code dentro do chat do app: ninguem aprova ferramentas nem responde perguntas interativas. */
const APP_NOTE = `# Claude Code no app
Você roda como o Claude Code da máquina do dono, com as ferramentas, as skills e os comandos dele. As ferramentas da agenda são as do servidor MCP \`${AGENDA_SERVER}\`.
- Ninguém aprova ferramentas pelo app: o modo automático decide. Se uma ação for recusada, diga o que você queria fazer e o que faltou.
- Não há perguntas interativas: quando precisar de uma escolha, pergunte no texto da resposta.`;

/** O nome que o chat mostra para cada ferramenta nativa do Claude Code; as da agenda usam os nomes em portugues de `claude-code-labels.ts`. */
const TOOL_LABELS: Record<string, string> = {
  Bash: "Rodou um comando",
  BashOutput: "Leu a saída de um comando",
  KillShell: "Parou um comando",
  Read: "Leu um arquivo",
  Write: "Escreveu um arquivo",
  Edit: "Editou um arquivo",
  MultiEdit: "Editou um arquivo",
  NotebookEdit: "Editou um notebook",
  Glob: "Procurou arquivos",
  Grep: "Buscou no código",
  WebSearch: "Pesquisou na web",
  WebFetch: "Leu uma página",
  Skill: "Usou uma skill",
  Agent: "Chamou um subagente",
  Task: "Chamou um subagente",
  TodoWrite: "Atualizou a lista de passos",
  ToolSearch: "Procurou ferramentas",
};

function toolLabel(name: string): string {
  const prefix = `mcp__${AGENDA_SERVER}__`;
  if (name.startsWith(prefix)) return agendaToolLabel(name.slice(prefix.length));
  if (name.startsWith("mcp__")) return `Usou ${name.slice(5).replace(/__/g, " · ").replace(/_/g, " ")}`;
  return TOOL_LABELS[name] ?? `Usou ${name}`;
}

/** O texto de um resultado de ferramenta: uma string ou blocos (so o texto deles conta). */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text"
      ? String((block as { text?: unknown }).text ?? "") : ""))
    .filter(Boolean)
    .join("\n");
}

const NOT_FOUND_SESSION = /no conversation found|session .*not found/i;

/**
 * Roda um turno no `claude` desta maquina com o login da assinatura (ADR 0037), pelo Agent SDK: o Claude Code faz o
 * proprio loop, com as ferramentas, as skills e os comandos `/` dele, e a agenda pelo MCP. O que ele pensa e cada
 * ferramenta viram o rastro do modo modelo; o fim traz a resposta, o modelo, os tokens e o custo estimado.
 */
export class ClaudeCodeAgent implements ClaudeCodeChat {
  private readonly env: () => ClaudeCodeEnv;
  private readonly sdk: () => Promise<ClaudeAgentSdk>;
  private readonly status: ClaudeCodeStatusSource;
  private readonly logger = new Logger(ClaudeCodeAgent.name);
  readonly owner: string;

  constructor(private readonly config: ClaudeCodeAgentConfig) {
    this.owner = config.owner;
    this.env = config.env ?? (() => claudeCodeEnvFrom());
    this.sdk = config.sdk ?? loadClaudeAgentSdk;
    this.status = config.status ?? claudeCodeProbe;
  }

  async chat(input: ClaudeCodeTurnInput): Promise<ClaudeCodeReply> {
    const status = await this.status.status();
    if (!status.available) throw new ClaudeCodeError(status.reason);
    const model = status.models.find((item) => item.id === input.selection.model);
    try {
      return await this.turn(input, model, input.resume);
    } catch (error) {
      // A sessao sumiu do disco (apagada, outra conta): o turno comeca outra, em vez de falhar a conversa para sempre.
      if (input.resume && !input.signal.aborted && error instanceof ClaudeCodeError && NOT_FOUND_SESSION.test(error.message)) {
        return this.turn(input, model, undefined);
      }
      throw error;
    }
  }

  private async turn(input: ClaudeCodeTurnInput, declared: ClaudeCodeModel | undefined, resume: string | undefined): Promise<ClaudeCodeReply> {
    const { selection, text, signal, onTrace } = input;
    const env = this.env();
    const { query } = await this.sdk();
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const stop = () => abort.abort();
    if (signal.aborted) abort.abort();
    signal.addEventListener("abort", stop, { once: true });

    const trace = new ClaudeCodeTrace(text, PROVIDER_NAME);
    const observer = input.observer;
    const level = effortSent(selection, declared);
    const effort = level && EFFORT_NAMES[level];
    let model: string | undefined;
    let lastText = "";
    const commandOutput: string[] = [];
    let result: Extract<ClaudeMessage, { type: "result" }> | undefined;
    const sessions: Promise<void>[] = [];
    const started = new Map<string, ClaudeToolCall>();
    // A recusa de quem observa (o lease perdido, por exemplo) sobe como veio: nao e falha do Claude Code.
    let observerFailure: { error: unknown } | undefined;
    const observe = async (call: () => void | Promise<void> | undefined): Promise<void> => {
      try {
        await call();
      } catch (error) {
        observerFailure = { error };
        throw error;
      }
    };

    const agenda = this.config.agenda;
    const options: ClaudeQueryOptions = {
      cwd: claudeCodeCwd(env),
      env: claudeChildEnv(),
      pathToClaudeCodeExecutable: env.BRAID_CLAUDE_EXECUTABLE ?? DEFAULT_CLAUDE_EXECUTABLE,
      abortController: abort,
      ...(selection.model !== CLAUDE_CODE_DEFAULT_MODEL ? { model: selection.model } : {}),
      ...(level ? { effort: level } : {}),
      // Sempre as duas: desligada no app vence o que o dono tiver ligado no `claude` dele.
      settings: { fastMode: selection.fast === true && declared?.fast === true, ultracode: selection.ultracode === true && declared?.ultracode === true },
      thinking: { type: "adaptive", display: "summarized" },
      // Ninguem aprova ferramentas pelo app: o modo automatico decide, e o que ele nao sabe decidir e recusado.
      permissionMode: "auto",
      canUseTool: async () => ({
        behavior: "deny",
        message: "Ninguém pode aprovar esta ferramenta pelo app agora. Diga à pessoa o que você queria fazer e por quê.",
      }),
      disallowedTools: ["AskUserQuestion"],
      // So observa: a resposta vazia nao mexe na permissao. O gancho e a unica passagem que as chamadas de subagente tambem fazem.
      ...(observer?.toolStarting
        ? {
          hooks: {
            PreToolUse: [{
              hooks: [async (hook) => {
                if (hook.hook_event_name !== "PreToolUse") return {};
                try {
                  await observe(() => observer.toolStarting?.(hook.tool_name));
                  return {};
                } catch {
                  abort.abort();
                  return {
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse" as const,
                      permissionDecision: "deny" as const,
                      permissionDecisionReason: "O turno parou antes de rodar esta ferramenta.",
                    },
                  };
                }
              }],
            }],
          },
        }
        : {}),
      systemPrompt: { type: "preset", preset: "claude_code", append: `${this.config.system}\n\n${APP_NOTE}\n\n${input.context}` },
      ...(resume ? { resume } : { sessionId: randomUUID() }),
      ...(agenda
        ? {
          mcpServers: {
            [AGENDA_SERVER]: {
              type: "http",
              url: agenda.url,
              // O que este turno criar na agenda sai assinado pelo modelo da Anthropic que respondeu.
              headers: {
                authorization: `Bearer ${agenda.token}`,
                "x-braid-model-provider": "anthropic",
                "x-braid-model": selection.model === CLAUDE_CODE_DEFAULT_MODEL ? "claude-code" : selection.model,
              },
            },
          },
          allowedTools: [`mcp__${AGENDA_SERVER}`],
        }
        : {}),
    };

    const fail = (reason: string): never => {
      onTrace?.(trace.finish({ error: reason }, { model, effort }));
      throw new ClaudeCodeError(reason);
    };

    try {
      for await (const message of query({ prompt: text, options })) {
        if (message.type === "system" && message.subtype === "init") {
          model = message.model;
          if (input.onSession) {
            // Sem a sessao gravada o turno ainda responde, mas o seguinte abre outra e a conversa perde o contexto.
            const sessionId = message.session_id;
            sessions.push(input.onSession(sessionId).catch((error: unknown) => {
              this.logger.warn(`não gravou a sessão ${sessionId} do Claude Code; o próximo turno abre outra: ${error instanceof Error ? error.message : String(error)}`);
            }));
          }
          continue;
        }
        if (message.type === "system" && message.subtype === "local_command_output") {
          if (message.content.trim()) commandOutput.push(message.content.trim());
          continue;
        }
        if (message.type === "assistant") {
          // O que os subagentes fazem fica dentro do passo do subagente: o rastro mostra so a conversa principal.
          if (message.parent_tool_use_id) continue;
          let changed = false;
          const texts: string[] = [];
          const calls: ClaudeToolCall[] = [];
          for (const block of message.message.content) {
            if (block.type === "thinking") {
              if (trace.thought(block.thinking)) changed = true;
            } else if (block.type === "text") {
              if (block.text.trim()) texts.push(block.text);
            } else if (block.type === "tool_use" || block.type === "server_tool_use" || block.type === "mcp_tool_use") {
              const name = "server_name" in block ? `mcp__${String(block.server_name)}__${block.name}` : block.name;
              const label = toolLabel(name);
              trace.toolStarted(block.id, name, block.input, label);
              const call: ClaudeToolCall = { id: block.id, name, label, input: block.input };
              calls.push(call);
              started.set(call.id, call);
              changed = true;
            }
          }
          if (texts.length > 0) lastText = texts.join("\n\n");
          if (changed) onTrace?.(trace.snapshot());
          if (texts.length > 0 || calls.length > 0) {
            await observe(() => observer?.assistantMessage?.({ text: texts.join("\n\n"), toolCalls: calls.map(({ id, name }) => ({ id, name })) }));
          }
          for (const call of calls) await observe(() => observer?.toolStarted?.(call));
          continue;
        }
        if (message.type === "user") {
          if (message.parent_tool_use_id || typeof message.message.content === "string") continue;
          let changed = false;
          const finished: ClaudeToolResult[] = [];
          for (const block of message.message.content) {
            if (block.type !== "tool_result") continue;
            trace.toolCompleted(block.tool_use_id, { content: resultText(block.content), isError: block.is_error === true });
            const known = started.get(block.tool_use_id);
            if (known) finished.push({ id: known.id, name: known.name, label: known.label, isError: block.is_error === true });
            changed = true;
          }
          if (changed) onTrace?.(trace.snapshot());
          for (const result of finished) await observe(() => observer?.toolFinished?.(result));
          continue;
        }
        if (message.type === "result") result = message;
      }
    } catch (error) {
      await Promise.all(sessions);
      // Depois de abortar, o que o `claude` lanca e outra coisa: a causa e a de quem observa.
      if (observerFailure) throw observerFailure.error;
      if (signal.aborted) {
        onTrace?.(trace.finish({ error: "A execução foi cancelada." }, { model, effort }));
        throw error;
      }
      if (timedOut) fail("O Claude Code demorou demais e o turno parou.");
      fail(`O Claude Code parou com um erro: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
    await Promise.all(sessions);
    if (observerFailure) throw (observerFailure as { error: unknown }).error;

    if (!result) return fail("O Claude Code terminou sem responder.");
    const usage = emptyUsage();
    usage.calls = result.num_turns;
    usage.input = result.usage.input_tokens ?? 0;
    usage.output = result.usage.output_tokens ?? 0;
    usage.cacheRead = result.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite = result.usage.cache_creation_input_tokens ?? 0;
    model = Object.keys(result.modelUsage ?? {})[0] ?? model;
    const extra: AgentTraceField[] = [];
    if (result.total_cost_usd > 0) extra.push({ label: "Custo estimado (USD)", value: result.total_cost_usd.toFixed(4) });

    if (result.subtype !== "success" || result.is_error) {
      const reason = (result.subtype === "success" ? result.result : result.errors.join("\n")).trim()
        || "O Claude Code não terminou o pedido.";
      onTrace?.(trace.finish({ error: reason }, { model, effort, usage, extra }));
      throw new ClaudeCodeError(reason);
    }
    const answer = result.result.trim() || lastText.trim() || commandOutput.join("\n\n") || "Feito.";
    return {
      text: answer,
      trace: trace.finish({ output: answer }, { model, effort, usage, extra }),
      ...(model ? { model } : {}),
      usage,
      costUsd: result.total_cost_usd,
    };
  }
}
