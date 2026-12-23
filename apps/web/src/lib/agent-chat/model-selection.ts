import type { ModelEffort, ModelOptionsDto, ModelProvider, ModelProviderOptionDto, ModelSelection } from "@repo/contracts";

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

export function providerOf(options: ModelOptionsDto, id: ModelProvider): ModelProviderOptionDto | undefined {
  return options.providers.find((provider) => provider.id === id);
}

/** O nome curto do modelo ("Sonnet 5.5"); sem ele na lista, o proprio id. */
export function modelName(options: ModelOptionsDto | null, selection: Pick<ModelSelection, "provider" | "model">): string {
  const found = options && providerOf(options, selection.provider)?.models.find((model) => model.id === selection.model);
  return found?.name ?? selection.model;
}

/** O nome do provedor ("Anthropic"); sem ele na lista, o proprio id. */
export function providerName(options: ModelOptionsDto | null, id: ModelProvider): string {
  return (options && providerOf(options, id)?.name) || id;
}

/** O rodape como o app Android ainda o mostra: fica so para as fixtures dele ate a #523; o web usa `replyFooter`. */
export function modelFooter(options: ModelOptionsDto | null, selection: ModelSelection): string {
  const provider = selection.provider === "claude_code" ? "claude code" : selection.provider;
  return `${modelName(options, selection)} · ${EFFORT_LABELS[selection.effort]} · ${provider}`.toLowerCase();
}

/** A escolha roda pelo Claude Code da assinatura (ADR 0037): o chat oferece os comandos `/` dele. */
export function isClaudeCode(selection: Pick<ModelSelection, "provider"> | null | undefined): boolean {
  return selection?.provider === "claude_code";
}

export function defaultSelectionState(options: ModelOptionsDto): StoredModelSelection {
  return { current: options.default, models: { [options.default.provider]: options.default.model } };
}

/**
 * A escolha inicial é o padrão da pessoa (`options.default`), não uma guardada no aparelho.
 * Confere a escolha da pessoa contra o que o servidor oferece: provedor desconhecido volta ao padrão do servidor;
 * modelo desconhecido vira o padrão do provedor; esforço desconhecido, o do padrão. Sem escolha, o padrão.
 */
export function resolveSelection(options: ModelOptionsDto, stored: StoredModelSelection | null): StoredModelSelection {
  const models = stored?.models ?? {};
  const current = stored?.current;
  const provider = current && providerOf(options, current.provider);
  if (!current || !provider) return { current: options.default, models: { ...models, [options.default.provider]: options.default.model } };
  const model = provider.models.some((entry) => entry.id === current.model) ? current.model : provider.defaultModel;
  const effort = options.efforts.includes(current.effort) ? current.effort : options.default.effort;
  return { current: { ...current, model, effort }, models: { ...models, [current.provider]: model } };
}

/** Troca de provedor: usa o modelo que ele tinha na ultima vez (se ainda existe) ou o padrao dele. */
export function withProvider(options: ModelOptionsDto, state: StoredModelSelection, id: ModelProvider): StoredModelSelection {
  const provider = providerOf(options, id);
  if (!provider) return state;
  const remembered = state.models[id];
  const model = remembered && provider.models.some((entry) => entry.id === remembered) ? remembered : provider.defaultModel;
  return { current: { ...state.current, provider: id, model }, models: { ...state.models, [id]: model } };
}

export function withModel(state: StoredModelSelection, model: string): StoredModelSelection {
  return { current: { ...state.current, model }, models: { ...state.models, [state.current.provider]: model } };
}

export function withEffort(state: StoredModelSelection, effort: ModelEffort): StoredModelSelection {
  return { ...state, current: { ...state.current, effort } };
}
