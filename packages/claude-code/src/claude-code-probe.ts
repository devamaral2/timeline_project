import type { ClaudeCommandDto, ModelOptionDto } from "@repo/contracts";
import { offeredCommands } from "./claude-code-commands";
import { type ClaudeCodeEnv, DEFAULT_CLAUDE_EXECUTABLE, claudeChildEnv, claudeCodeCwd, claudeCodeEnabled, claudeCodeEnvFrom } from "./claude-code-env";
import { loadClaudeAgentSdk, type ClaudeAgentSdk } from "./claude-code-sdk";

/** O que o `claude` desta maquina diz de si sem gastar nada: a conta, os modelos e os comandos `/`. */
export type ClaudeCodeStatus =
  | { available: true; subscription: string; models: ModelOptionDto[]; commands: ClaudeCommandDto[] }
  | { available: false; reason: string };

export interface ClaudeCodeStatusSource {
  status(): Promise<ClaudeCodeStatus>;
}

/** A conta, os comandos e os modelos mudam devagar (uma skill nova, outro login): cinco minutos de cache bastam. */
const STATUS_TTL_MS = 5 * 60 * 1000;
/** Sem resposta (o `claude` fora do PATH, sem login), tenta de novo logo. */
const RETRY_MS = 30 * 1000;
/** A primeira subida do `claude` leva alguns segundos; mais que isso e um problema. */
const PROBE_TIMEOUT_MS = 30 * 1000;

/** O modelo que o seletor marca: o padrao do proprio Claude Code (o que a pessoa escolheu nele). */
export const CLAUDE_CODE_DEFAULT_MODEL = "default";

/**
 * Le o `initialize` do `claude` (ADR 0037) com uma conversa que nunca manda mensagem: nenhum pedido chega ao modelo.
 * So vale a assinatura: com uma chave de API ou um provedor de nuvem no lugar do login, o provedor fica desligado.
 */
export class ClaudeCodeProbe implements ClaudeCodeStatusSource {
  private cached?: { status: ClaudeCodeStatus; until: number };
  private loading?: Promise<ClaudeCodeStatus>;

  constructor(
    private readonly env: () => ClaudeCodeEnv = () => claudeCodeEnvFrom(),
    private readonly sdk: () => Promise<ClaudeAgentSdk> = loadClaudeAgentSdk,
    private readonly clock: () => number = Date.now,
  ) {}

  async status(): Promise<ClaudeCodeStatus> {
    const env = this.env();
    if (!claudeCodeEnabled(env)) return { available: false, reason: "O Claude Code está desligado neste ambiente." };
    if (this.cached && this.cached.until > this.clock()) return this.cached.status;
    this.loading ??= this.probe(env).finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  private async probe(env: ClaudeCodeEnv): Promise<ClaudeCodeStatus> {
    let status: ClaudeCodeStatus;
    try {
      status = await this.read(env);
    } catch (error) {
      status = { available: false, reason: `Não foi possível abrir o Claude Code: ${error instanceof Error ? error.message : String(error)}` };
    }
    this.cached = { status, until: this.clock() + (status.available ? STATUS_TTL_MS : RETRY_MS) };
    return status;
  }

  private async read(env: ClaudeCodeEnv): Promise<ClaudeCodeStatus> {
    const { query } = await this.sdk();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
    const silent = (async function* () {
      await new Promise<never>(() => {});
    })();
    const session = query({
      prompt: silent,
      options: {
        cwd: claudeCodeCwd(env),
        env: claudeChildEnv(),
        pathToClaudeCodeExecutable: env.BRAID_CLAUDE_EXECUTABLE ?? DEFAULT_CLAUDE_EXECUTABLE,
        abortController: abort,
        persistSession: false,
        allowedTools: [],
        settings: { disableAllHooks: true },
      },
    });
    try {
      const init = await session.initializationResult();
      const account = init.account ?? {};
      if (account.apiKeySource || (account.apiProvider && account.apiProvider !== "firstParty")) {
        return { available: false, reason: "O Claude Code desta máquina não está na assinatura (usa chave de API ou outro provedor)." };
      }
      if (!account.subscriptionType) {
        return { available: false, reason: "O Claude Code desta máquina não está logado na assinatura (`claude auth login`)." };
      }
      const models = (init.models ?? []).map((model): ModelOptionDto => ({
        id: model.value,
        name: model.value === CLAUDE_CODE_DEFAULT_MODEL ? "Padrão do Claude Code" : (model.displayName?.trim() || model.value),
      }));
      return {
        available: true,
        subscription: account.subscriptionType,
        models: models.length > 0 ? models : [{ id: CLAUDE_CODE_DEFAULT_MODEL, name: "Padrão do Claude Code" }],
        commands: offeredCommands(init.commands ?? []),
      };
    } finally {
      clearTimeout(timer);
      session.close();
    }
  }
}

/** Um so por processo: a lista do seletor, os comandos `/` e o turno leem o mesmo cache. */
export const claudeCodeProbe = new ClaudeCodeProbe();
