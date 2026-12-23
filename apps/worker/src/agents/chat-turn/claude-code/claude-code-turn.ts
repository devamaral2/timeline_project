import { sanitizeEntries } from "@repo/sanitizer";
import { LeaseLostError, RunCancelledError, RunFailedError, WorkerShutdownError } from "@repo/agents";
import { APP_OWN_TOOLS } from "@repo/agents/store";
import {
  AGENDA_SERVER,
  ClaudeCodeAgent,
  type ClaudeCodeAgentConfig,
  type ClaudeCodeChat,
  claudeCodeEnabled,
  claudeCodeEnvFrom,
  claudeCodeOwner,
} from "@repo/claude-code";
import type { MachineOwner } from "@repo/runtime/machine-owner";
import type { ModelProvider, ProviderTurn, ProviderTurnRequest, TurnContext, TurnOutcome } from "../destination";
import { fetchWithRunCredential, openRunCredential, type RunCredential } from "../../run-token/run-credential";
import { createRunTokenIssuer, type RunTokenIssuer } from "../../run-token/run-token-issuer";
import { type AgendaRelay, openAgendaRelay } from "./agenda-relay";
import { claudeCodeContext, claudeCodeSystemPrompt } from "./prompt";
import { createTraceWriter, readFence } from "./trace-writer";

/** O que o turno responde quando o Claude Code da assinatura nao esta ligado neste ambiente (ou nao ha dono configurado). */
export const CLAUDE_CODE_OFF_MESSAGE = "O Claude Code da assinatura está desligado neste ambiente.";

/** O pedido de outra pessoa que chega ao Claude Code da assinatura: o `claude` desta maquina so atende o dono. */
export const CLAUDE_CODE_OWNER_ONLY_MESSAGE = "O Claude Code da assinatura só atende o dono desta máquina.";

/**
 * O turno do Claude Code que ja tinha recebido a mensagem quando a execucao voltou para a fila (o worker caiu no meio):
 * repetir refaria os comandos e as edicoes que ele ja fez.
 */
export const CLAUDE_CODE_INTERRUPTED_MESSAGE =
  "O turno parou no meio (o worker reiniciou) e não foi repetido, para o Claude Code não refazer o que já fez. Mande de novo se quiser continuar.";

const PROVIDER: ModelProvider = "claude_code";

/** O `claude` anota a sessao dele na conversa; o turno seguinte a retoma (ADR 0037, item 5). */
const SESSION_META_KEY = "claudeSessionId";

/** O auth local, como no `apps/mcp`. */
const DEFAULT_AUTH_SERVICE_URL = "http://127.0.0.1:3002";

type Source = Record<string, string | undefined>;

/** As ferramentas do proprio Claude Code que nao trazem conteudo de lugar nenhum; as de um subagente passam uma a uma. */
const CONTENTLESS_TOOLS: ReadonlySet<string> = new Set([
  "Agent",
  "Task",
  "TaskCreate",
  "TaskUpdate",
  "TaskList",
  "TaskGet",
  "TodoWrite",
  "ToolSearch",
  "EnterPlanMode",
  "ExitPlanMode",
]);

/** A ferramenta le algo de fora do app (ADR 0082). Da agenda, so as do proprio app; qualquer nome novo conta como de fora. */
function readsOutside(name: string, agenda: boolean): boolean {
  if (CONTENTLESS_TOOLS.has(name)) return false;
  const prefix = `mcp__${AGENDA_SERVER}__`;
  return !(agenda && name.startsWith(prefix) && APP_OWN_TOOLS.has(name.slice(prefix.length)));
}

export interface ClaudeCodeProviderTurnOptions {
  /** O ambiente de cada turno (lido no turno, nao na subida); o padrao e `process.env`. */
  env?: () => Source;
  /** O dono da maquina, o que o auth devolve para a chave que ela guarda; os testes trocam o auth. */
  owner?: MachineOwner;
  /** O relogio do contexto que o Claude Code recebe (agora, fuso). */
  now?: () => Date;
  /** Como o agente nasce; os testes entregam um `claude` de mentira. */
  createAgent?: (config: ClaudeCodeAgentConfig) => ClaudeCodeChat;
  /** O emissor do token por execucao na porta interna do auth; os testes trocam o relogio dele. */
  createIssuer?: (url: string, credentialFile?: string) => RunTokenIssuer;
}

/** A agenda de um turno: o MCP que o `claude` recebe e, com o token da execucao, o que o encerra e o fecha. */
interface Agenda {
  server?: { url: string; token: string };
  credential?: RunCredential;
  close(): Promise<void>;
}

/**
 * Com o emissor do auth (`AUTH_INTERNAL_URL`, ADR 0061), o MCP do app pelo auth com o token da execucao, atras do repasse do turno;
 * o primeiro token e pedido aqui, antes de a mensagem ser entregue. Sem o emissor, o turno segue sem a agenda.
 */
async function openAgenda(
  source: Source,
  ctx: TurnContext,
  createIssuer: (url: string, credentialFile?: string) => RunTokenIssuer,
): Promise<Agenda> {
  const issuerUrl = source.AUTH_INTERNAL_URL?.trim();
  if (!issuerUrl) return { close: async () => undefined };
  const credentialFile = source.AUTH_CREDENTIAL_FILE?.trim() || undefined;
  const credential = openRunCredential(
    createIssuer(issuerUrl, credentialFile),
    { userId: ctx.run.userId, runId: ctx.run.id, projectId: ctx.run.projectId ?? null, role: "organizador", destination: "app-mcp" },
    { signal: ctx.signal },
  );
  let relay: AgendaRelay;
  try {
    await credential.token();
    const upstream = `${(source.AUTH_SERVICE_URL?.trim() || DEFAULT_AUTH_SERVICE_URL).replace(/\/+$/, "")}/mcp`;
    relay = await openAgendaRelay({ upstream, runId: ctx.run.id, fetch: fetchWithRunCredential(credential) });
  } catch (error) {
    credential.close();
    throw error;
  }
  return {
    server: { url: relay.url, token: relay.token },
    credential,
    async close() {
      credential.close();
      await relay.close();
    },
  };
}

/** O log ja registra que o Claude Code recebeu a mensagem deste turno (uma tentativa anterior chegou a entrega-la). */
async function delivered(ctx: TurnContext): Promise<boolean> {
  for (let afterSeq = 0; ; ) {
    const page = await ctx.store.log.read(ctx.run.id, { afterSeq, limit: 500 });
    if (page.some((entry) => entry.type === "answered.by" && (entry.payload as { provider?: string } | null)?.provider === PROVIDER)) return true;
    if (page.length < 500) return false;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}

/** Erros que sao do runtime (cancelamento, lease, desligamento): sobem como vieram, o worker sabe o que fazer com eles. */
const isRuntimeStop = (error: unknown): boolean =>
  error instanceof LeaseLostError || error instanceof RunCancelledError || error instanceof WorkerShutdownError;

/**
 * O turno do provedor `claude_code` (ADR 0037) no ramo de modelo do `chat-turn`: conduz o `ClaudeCodeAgent` (o laco e do
 * proprio Claude Code, nao do pi) e escreve no log da execucao o mesmo que o ramo do pi: o rastro (`message`, `tool.*`),
 * `usage` e `answered.by`. O `resultado` do turno e a resposta, e vai para o historico dos turnos seguintes.
 *
 * - So o dono desta maquina (o usuario que o auth devolve para a chave de acesso que ela guarda), e so com o ambiente ligado (`BRAID_CLAUDE_CODE`, ou desenvolvimento).
 * - `answered.by` (o modelo do seletor) e gravado antes de entregar a mensagem ao `claude`: e a marca de "ja entregue"; no fim
 *   ele e gravado de novo com o modelo que o `claude` diz ter usado, se for outro. Uma nova tentativa que
 *   a encontra termina com o aviso em vez de repetir (o Claude Code pode ja ter rodado comandos e editado arquivos); uma
 *   que cai antes da marca roda normal.
 * - Depois da entrega, toda falha do agente falha a execucao sem nova tentativa.
 * - Com o emissor do auth, a agenda usa o token da execucao (ADR 0061): a recusa da pessoa encerra o turno, sem nova tentativa.
 * - A conversa e a sessao do Claude Code: o id dela fica em `agent_conversations.meta.claudeSessionId` e o turno seguinte
 *   a retoma; o historico nao e reenviado.
 */
export function createClaudeCodeProviderTurn(options: ClaudeCodeProviderTurnOptions = {}): ProviderTurn {
  const readEnv = options.env ?? (() => process.env as Source);
  const now = options.now ?? (() => new Date());
  const createAgent = options.createAgent ?? ((config: ClaudeCodeAgentConfig) => new ClaudeCodeAgent(config));
  const createIssuer =
    options.createIssuer ??
    ((url: string, credentialFile?: string) => createRunTokenIssuer({ url, ...(credentialFile ? { credentialFile } : {}) }));

  return {
    providers: [PROVIDER],
    async run(ctx: TurnContext, request: ProviderTurnRequest): Promise<TurnOutcome> {
      const source = readEnv();
      const env = claudeCodeEnvFrom(source);
      // Desligado no ambiente nem pergunta ao auth. Ligado, o dono e o usuario que o auth devolve para a chave desta maquina agora:
      // sem chave, com ela recusada (revogada, vencida) ou com o auth fora do ar nao ha dono, e o turno falha fechado.
      if (!claudeCodeEnabled(env)) throw new RunFailedError(CLAUDE_CODE_OFF_MESSAGE, false);
      const owner = await claudeCodeOwner(env, options.owner);
      if (!owner) throw new RunFailedError(CLAUDE_CODE_OFF_MESSAGE, false);
      // O `claude` roda com as permissoes do dono: o turno de outra pessoa nao chega a ele, venha de que rota vier.
      if (ctx.run.userId !== owner) throw new RunFailedError(CLAUDE_CODE_OWNER_ONLY_MESSAGE, false);
      if (await delivered(ctx)) throw new RunFailedError(CLAUDE_CODE_INTERRUPTED_MESSAGE, false);

      const { choice } = request;
      const fence = await readFence(ctx.store, ctx.run.id, ctx.signal);
      const trace = createTraceWriter(ctx.store, ctx.run.id, fence, now);
      const conversationId = ctx.run.conversationId;
      const resume = conversationId
        ? ((await ctx.store.conversations.get(conversationId, ctx.run.userId))?.meta[SESSION_META_KEY] as string | undefined)
        : undefined;
      const agenda = await openAgenda(source, ctx, createIssuer);
      const refused = agenda.credential?.refused;
      const signal = refused ? AbortSignal.any([ctx.signal, refused]) : ctx.signal;
      try {
        const run = agenda.credential !== undefined;
        const system = claudeCodeSystemPrompt({ agenda: agenda.server !== undefined, run });
        // A chave do dono serviu so para achar o dono: o agente nao a recebe.
        const agentEnv = { ...env, BRAID_OWNER_ACCESS_KEY: undefined };
        const agent = createAgent({ owner, system, ...(agenda.server ? { agenda: agenda.server } : {}), env: () => agentEnv });
        const model = choice.model;

        // A marca de "ja entregue" vai antes da mensagem sair daqui.
        await ctx.store.log.append(ctx.run.id, sanitizeEntries([{ type: "answered.by", payload: { provider: PROVIDER, model, effort: choice.effort } }]), fence);

        let lastAnswer: string | undefined;
        try {
          const reply = await agent.chat({
            selection: { provider: PROVIDER, model, effort: choice.effort },
            text: request.prompt,
            context: claudeCodeContext({ now: now(), ...(run ? {} : { conversationId: conversationId ?? ctx.run.id }), model }),
            ...(resume ? { resume } : {}),
            signal,
            onSession: async (sessionId) => {
              if (conversationId) await ctx.store.conversations.update(conversationId, { meta: { [SESSION_META_KEY]: sessionId } }, ctx.run.userId);
            },
            observer: {
              // Marca antes de a ferramenta rodar: o que o turno gravar depois dela ja sai com a origem certa.
              async toolStarting(name) {
                if (readsOutside(name, agenda.server !== undefined)) await ctx.store.runs.markOutsideRead(ctx.run.id);
              },
              async assistantMessage(message) {
                await trace.assistantMessage({ ...message, model });
                lastAnswer = message.toolCalls.length === 0 ? message.text : undefined;
              },
              toolStarted: (call) => trace.toolStarted({ id: call.id, name: call.name, args: call.input }),
              toolFinished: (result) => trace.toolFinished({ id: result.id, name: result.name, isError: result.isError }),
            },
          });
          // A resposta que o assistente nao disse numa mensagem (um comando local do Claude Code, por exemplo) tambem fecha o log.
          if (lastAnswer?.trim() !== reply.text.trim()) await trace.assistantMessage({ text: reply.text, toolCalls: [], model });
          await ctx.updates.write("usage", {
            provider: PROVIDER,
            model: reply.model ?? model,
            // Como o ramo do pi: a entrada conta o que veio do cache e o que foi gravado nele.
            inputTokens: reply.usage.input + reply.usage.cacheRead + reply.usage.cacheWrite,
            outputTokens: reply.usage.output,
            costUsd: reply.costUsd,
            round: 1,
            cacheReadTokens: reply.usage.cacheRead,
            cacheWriteTokens: reply.usage.cacheWrite,
            ...(reply.usage.cacheRead + reply.usage.cacheWrite > 0 ? { cacheTtlKind: "provider_managed" as const } : {}),
          });
          // O modelo que o `claude` diz ter usado (o seletor pode ter dito `default` ou um apelido): quem responde, no fim, e ele.
          if (reply.model && reply.model !== model) {
            await ctx.updates.write("answered.by", { provider: PROVIDER, model: reply.model, effort: choice.effort });
          }
          // O `claude` que terminou sem reparar na recusa nao transforma o turno em sucesso.
          refused?.throwIfAborted();
          return { text: reply.text };
        } catch (error) {
          if (isRuntimeStop(error)) throw error;
          if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : error;
          // Depois da entrega repetir refaria o que o Claude Code ja fez: a falha encerra a execucao.
          throw new RunFailedError(error instanceof Error ? error.message : String(error), false);
        }
      } finally {
        await agenda.close();
      }
    },
  };
}
