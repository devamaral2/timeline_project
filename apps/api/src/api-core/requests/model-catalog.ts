import type { ModelOptionDto, ModelOptionsDto, ModelProvider, ModelProviderOptionDto, ModelSelection } from "@repo/contracts";
import {
  CatalogModelLists as SharedModelLists, DEFAULT_EFFORT, MODEL_EFFORTS, modelOptions as sharedModelOptions, providerKeysFromEnv, selectionProblem as sharedSelectionProblem,
  type CatalogHttp,
} from "@repo/agents/catalog";
import { CLAUDE_CODE_DEFAULT_MODEL, claudeCodeEnabled, claudeCodeOwner, claudeCodeProbe, type ClaudeCodeStatusSource } from "@repo/claude-code";
import { getServerEnv, type ServerEnv } from "../../config/env";

/**
 * Os modelos que o seletor do modo modelo oferece (ADR 0019). A Anthropic, a OpenAI e o OpenRouter sao do catalogo do
 * `@repo/agents/catalog` (o mesmo que o worker usa para escolher o modelo do turno); o Claude Code da assinatura entra
 * por cima, com a lista que o proprio `claude` anuncia (ADR 0037): sem ele com login, o provedor nao aparece.
 */
const CLAUDE_CODE_NAME = "Claude (assinatura)";

const keysOf = (env: ServerEnv) =>
  providerKeysFromEnv({ ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY, OPENAI_API_KEY: env.OPENAI_API_KEY, OPENROUTER_API_KEY: env.OPENROUTER_API_KEY });

/**
 * Os provedores ligados neste ambiente, na ordem do seletor: os que tem chave e o Claude Code da assinatura onde ele
 * esta ligado. Se o `claude` tem login so a lista de modelos dele sabe (vazia, o provedor sai das opcoes).
 */
export function enabledProviders(env: ServerEnv = getServerEnv()): ModelProvider[] {
  const withKeys = (["anthropic", "openai", "openrouter"] as const).filter((provider) => keysOf(env)[provider] !== undefined);
  return claudeCodeEnabled(env) ? [...withKeys, "claude_code"] : withKeys;
}

/** O modo modelo existe neste ambiente: sem nenhum provedor ligado, as rotas do modo respondem 404. */
export function modelModeEnabled(env: ServerEnv = getServerEnv()): boolean {
  return enabledProviders(env).length > 0;
}

/** De onde vem a lista de modelos de cada provedor. */
export interface ModelLists {
  models(provider: ModelProvider): Promise<ModelOptionDto[]>;
}

/** O catalogo compartilhado, mais o Claude Code da assinatura, que e do `claude` desta maquina. */
export class CatalogModelLists implements ModelLists {
  private readonly shared: SharedModelLists;

  constructor(
    request: typeof fetch = fetch,
    clock: () => number = Date.now,
    private readonly claudeCode: ClaudeCodeStatusSource = claudeCodeProbe,
  ) {
    this.shared = new SharedModelLists(request as CatalogHttp, clock);
  }

  async models(provider: ModelProvider): Promise<ModelOptionDto[]> {
    if (provider !== "claude_code") return this.shared.models(provider);
    const status = await this.claudeCode.status();
    return status.available ? status.models.map((model) => ({ ...model })) : [];
  }
}

const sharedLists = new CatalogModelLists();

/**
 * `GET /api/requests/model/options`; `undefined` sem nenhum provedor. Com `viewer` (o usuario que pergunta), o Claude Code
 * da assinatura so entra para o dono da maquina (ADR 0037), e a lista dele, que abre o `claude`, nem e consultada para os outros.
 */
export async function modelOptions(
  env: ServerEnv = getServerEnv(),
  lists: ModelLists = sharedLists,
  viewer?: string,
): Promise<ModelOptionsDto | undefined> {
  const base = await sharedModelOptions(keysOf(env), lists);
  const providers: ModelProviderOptionDto[] = [...(base?.providers ?? [])];
  if (claudeCodeEnabled(env) && (viewer === undefined || viewer === claudeCodeOwner())) {
    const models = await lists.models("claude_code");
    // Um provedor sem modelo nenhum (o Claude Code sem login) nao entra no seletor.
    if (models.length > 0) {
      const defaultModel = models.some((model) => model.id === CLAUDE_CODE_DEFAULT_MODEL) ? CLAUDE_CODE_DEFAULT_MODEL : (models[0]?.id ?? CLAUDE_CODE_DEFAULT_MODEL);
      providers.push({ id: "claude_code", name: CLAUDE_CODE_NAME, defaultModel, models });
    }
  }
  const first = providers[0];
  if (!first) return undefined;
  const efforts = base?.efforts ?? MODEL_EFFORTS;
  return { providers, efforts: [...efforts], default: { provider: first.id, model: first.defaultModel, effort: base?.default.effort ?? DEFAULT_EFFORT } };
}

/** Por que uma escolha nao vale aqui; `undefined` quando vale. */
export async function selectionProblem(
  selection: ModelSelection,
  env: ServerEnv = getServerEnv(),
  lists: ModelLists = sharedLists,
): Promise<string | undefined> {
  if (selection.provider !== "claude_code") return sharedSelectionProblem(selection, keysOf(env), lists);
  if (!claudeCodeEnabled(env)) return `O provedor ${selection.provider} não está ligado neste ambiente.`;
  const models = await lists.models("claude_code");
  if (models.length === 0) return `O provedor ${selection.provider} não está ligado neste ambiente.`;
  if (!models.some((model) => model.id === selection.model)) return `O modelo ${selection.model} não está na lista de ${CLAUDE_CODE_NAME}.`;
  return undefined;
}
