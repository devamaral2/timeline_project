import {
  isMachineProviderId, MACHINE_PROVIDER_LABEL, type ModelConnectionDto, type ModelEffort, MODEL_EFFORTS, type ModelOptionsDto, type ModelProvider, type ModelSelection,
} from "@repo/contracts";
import { CUSTOM_PROVIDER_LABEL, isCustomProviderId } from "@repo/contracts/providers";

export const EFFORT_LABELS: Record<ModelEffort, string> = {
  none: "Nenhum", minimal: "Mínimo", low: "Baixo", medium: "Médio", high: "Alto", xhigh: "Alto extra", max: "Máximo",
};

/** A escolha em memória do seletor: a atual e o último modelo de cada provedor (a troca de provedor o retoma). */
export interface StoredModelSelection {
  current: ModelSelection;
  models: Partial<Record<ModelProvider, string>>;
}

/** "A OpenAI não está ligada neste ambiente.": o aviso de um comando de provedor que a pessoa nao ligou. */
export function providerOffText(provider: ModelProvider): string {
  if (provider === "claude_code") return "O Claude Code da assinatura não está ligado neste ambiente.";
  if (provider === "openrouter") return "O OpenRouter não está ligado neste ambiente.";
  if (provider === "openai") return "A OpenAI não está ligada neste ambiente.";
  return provider === "anthropic" ? "A Anthropic não está ligada neste ambiente." : `O provedor ${provider} não está ligado neste ambiente.`;
}

/** As conexoes de um provedor nas opcoes; vazio quando a pessoa nao o tem. */
export function connectionsOf(options: ModelOptionsDto, provider: ModelProvider): ModelConnectionDto[] {
  return options.companies.flatMap((company) => company.models.flatMap((model) => model.connections.filter((connection) => connection.provider === provider)));
}

/** O nome do modelo ("Claude Sonnet 5.5"); sem ele na lista, o proprio id. */
export function modelName(options: ModelOptionsDto | null, selection: Pick<ModelSelection, "provider" | "model">): string {
  for (const company of options?.companies ?? []) {
    const found = company.models.find((model) => model.connections.some((item) => item.provider === selection.provider && item.model === selection.model));
    if (found) return found.name;
  }
  return selection.model;
}

/** O nome da conexao de um provedor ("Anthropic"); sem ele na lista, o proprio id ou, numa API personalizada ou num computador, o que ele e. */
export function providerName(options: ModelOptionsDto | null, id: ModelProvider): string {
  const listed = options && connectionsOf(options, id)[0]?.name;
  if (listed) return listed;
  if (isMachineProviderId(id)) return MACHINE_PROVIDER_LABEL;
  return isCustomProviderId(id) ? CUSTOM_PROVIDER_LABEL : id;
}

/** A escolha roda pelo Claude Code da assinatura (ADR 0037): o chat oferece os comandos `/` dele. */
export function isClaudeCode(selection: Pick<ModelSelection, "provider"> | null | undefined): boolean {
  return selection?.provider === "claude_code";
}

export function defaultSelectionState(options: ModelOptionsDto): StoredModelSelection {
  return { current: options.default, models: { [options.default.provider]: options.default.model } };
}

/** O modelo de um provedor: o lembrado, se ele ainda o oferece; senao o padrao dele, ou o primeiro. */
function providerModel(connections: readonly ModelConnectionDto[], remembered: string | undefined): string | undefined {
  return (connections.find((item) => item.model === remembered) ?? connections.find((item) => item.providerDefault) ?? connections[0])?.model;
}

/**
 * A escolha inicial é o padrão da pessoa (`options.default`), não uma guardada no aparelho.
 * Confere a escolha da pessoa contra o que o servidor oferece: provedor desconhecido volta ao padrão do servidor;
 * modelo desconhecido vira o padrão do provedor; esforço desconhecido, o do padrão. Sem escolha, o padrão.
 * O computador que desligou sai da lista, mas a escolha fica (ADR 0107): o pedido diz que ele está desligado, e a conversa não
 * passa para outro modelo sem a pessoa pedir.
 */
export function resolveSelection(options: ModelOptionsDto, stored: StoredModelSelection | null): StoredModelSelection {
  const models = stored?.models ?? {};
  const current = stored?.current;
  const connections = current ? connectionsOf(options, current.provider) : [];
  if (current && connections.length === 0 && isMachineProviderId(current.provider)) return { current, models };
  const model = current && providerModel(connections, current.model);
  if (!current || !model) return { current: options.default, models: { ...models, [options.default.provider]: options.default.model } };
  const effort = MODEL_EFFORTS.includes(current.effort) ? current.effort : options.default.effort;
  return { current: { ...current, model, effort }, models: { ...models, [current.provider]: model } };
}

/** Troca de provedor: usa o modelo que ele tinha na ultima vez (se ainda existe) ou o padrao dele. */
export function withProvider(options: ModelOptionsDto, state: StoredModelSelection, id: ModelProvider): StoredModelSelection {
  const model = providerModel(connectionsOf(options, id), state.models[id]);
  if (!model) return state;
  return { current: { ...state.current, provider: id, model }, models: { ...state.models, [id]: model } };
}
